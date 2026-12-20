import { useCallback, useEffect, useRef, useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { api, ApiError, onStateChanged } from '../lib/api';
import { Icon } from '../design-system/Icon';
import { Logo } from '../design-system/Logo';
import { WelcomeScreen } from './WelcomeScreen';
import { PinPad } from './PinPad';
import { SessionFlow } from './session/SessionFlow';
import { PassScan } from './PassScan';
import type { KioskPass } from '@shared/schemas/customerApp';

type Screen = 'welcome' | 'start' | 'scan';

/**
 * Customer-facing kiosk: welcome screen, the photo session (Phase 3), inactivity reset and the PIN-protected staff exit.
 * Session Pass scanning arrives with the customer app (Phase 5).
 */
export function KioskApp() {
  const [config, setConfig] = useState<KioskConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('welcome');
  const [exitOpen, setExitOpen] = useState(false);
  const [pass, setPass] = useState<KioskPass | null>(null);
  const taps = useRef<number[]>([]);
  const resetIdle = useRef<() => void>(() => {});

  const load = useCallback(async () => {
    try {
      setConfig(await api('kiosk:config'));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    return onStateChanged(() => void load());
  }, [load]);

  // Inactivity: any screen other than welcome returns to welcome after the configured time without touch.
  useEffect(() => {
    if (!config) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setScreen('welcome');
        setExitOpen(false);
      }, config.inactivityTimeoutSeconds * 1000);
    };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    resetIdle.current = reset;
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [config, screen]);

  // Block context menu and pinch/ctrl zoom in the customer screen.
  useEffect(() => {
    const prevent = (e: Event) => e.preventDefault();
    const wheel = (e: WheelEvent) => e.ctrlKey && e.preventDefault();
    window.addEventListener('contextmenu', prevent);
    window.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.removeEventListener('contextmenu', prevent);
      window.removeEventListener('wheel', wheel);
    };
  }, []);

  // Staff keyboard shortcut: Ctrl+Shift+E (Cmd+Shift+E on Mac) opens the PIN pad. The PIN is still required.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyE') {
        e.preventDefault();
        setExitOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const secretTap = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 3000), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      setExitOpen(true);
    }
  };

  const backToWelcome = useCallback(() => {
    setPass(null);
    setScreen('welcome');
  }, []);

  if (error) {
    return (
      <div className="kiosk-message">
        <Logo size={180} />
        <h1>The booth is taking a short break</h1>
        <p>Please ask our staff for help.</p>
      </div>
    );
  }
  if (!config) return <div className="kiosk-message" />;

  return (
    <div className={`kiosk${config.hideCursor ? ' kiosk--no-cursor' : ''}`}>
      {screen === 'welcome' && (
        <WelcomeScreen
          config={config}
          onStart={() => {
            setPass(null);
            setScreen('start');
          }}
          onScan={config.customerAppEnabled ? () => setScreen('scan') : undefined}
          footer={config.showConsentNotice ? <p className="welcome__consent">{config.consentNotice}</p> : null}
        />
      )}
      {screen === 'start' && <SessionFlow config={config} onExit={backToWelcome} keepAlive={() => resetIdle.current()} pass={pass} />}
      {screen === 'scan' &&
        (config.customerAppEnabled ? (
          <PassScan
            config={config}
            onBack={backToWelcome}
            onDesignHere={() => {
              setPass(null);
              setScreen('start');
            }}
            onPass={(p) => {
              setPass(p);
              setScreen('start');
            }}
            keepAlive={() => resetIdle.current()}
          />
        ) : (
          <NotYet
            config={config}
            icon="qrScan"
            title="Session Pass scanning is not set up yet"
            body="Please tap Start photo session to design your strip here."
            onBack={backToWelcome}
          />
        ))}

      <button type="button" className="kiosk-secret" aria-label="Staff" onPointerDown={secretTap} />
      {exitOpen && <PinPad onClose={() => setExitOpen(false)} />}
    </div>
  );
}

function NotYet({ config, icon, title, body, onBack }: { config: KioskConfig; icon: 'qrScan'; title: string; body: string; onBack: () => void }) {
  return (
    <div className="kscreen" style={{ ['--k-primary' as string]: config.primaryColor, ['--k-accent' as string]: config.accentColor }}>
      <div className="kscreen__icon">
        <Icon name={icon} size={64} />
      </div>
      <span className="kscreen__tag">Development preview</span>
      <h1 className="kscreen__title">{title}</h1>
      <p className="kscreen__body">{body}</p>
      <button type="button" className="kbtn kbtn--primary" onClick={onBack}>
        <Icon name="back" size={30} /> Back to start
      </button>
    </div>
  );
}
