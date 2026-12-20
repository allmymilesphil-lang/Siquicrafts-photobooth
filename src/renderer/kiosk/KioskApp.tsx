import { useCallback, useEffect, useRef, useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { api, ApiError, onStateChanged } from '../lib/api';
import { Icon } from '../design-system/Icon';
import { Logo } from '../design-system/Logo';
import { WelcomeScreen } from './WelcomeScreen';
import { PinPad } from './PinPad';

type Screen = 'welcome' | 'start' | 'scan';

/**
 * Customer-facing kiosk. Phase 1 delivers the welcome screen, live mode/branding updates,
 * inactivity reset and the PIN-protected staff exit. Capture flow screens arrive in Phase 3.
 */
export function KioskApp() {
  const [config, setConfig] = useState<KioskConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('welcome');
  const [exitOpen, setExitOpen] = useState(false);
  const taps = useRef<number[]>([]);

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

  const secretTap = () => {
    const now = Date.now();
    taps.current = [...taps.current.filter((t) => now - t < 3000), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      setExitOpen(true);
    }
  };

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
    <div className="kiosk">
      {screen === 'welcome' && (
        <WelcomeScreen
          config={config}
          onStart={() => setScreen('start')}
          onScan={() => setScreen('scan')}
          footer={config.showConsentNotice ? <p className="welcome__consent">{config.consentNotice}</p> : null}
        />
      )}
      {screen === 'start' && (
        <NotYet
          config={config}
          icon="camera"
          title="Photo sessions are coming soon"
          body="This booth is being set up. Template selection and photo capture are added in the next development phase."
          onBack={() => setScreen('welcome')}
        />
      )}
      {screen === 'scan' && (
        <NotYet
          config={config}
          icon="qrScan"
          title="Session Pass scanning is coming soon"
          body="Soon you can prepare your design in the SiquiCrafts app while you wait in line, then scan your pass here."
          onBack={() => setScreen('welcome')}
        />
      )}

      <button type="button" className="kiosk-secret" aria-label="Staff" onPointerDown={secretTap} />
      {exitOpen && <PinPad onClose={() => setExitOpen(false)} />}
    </div>
  );
}

function NotYet({ config, icon, title, body, onBack }: { config: KioskConfig; icon: 'camera' | 'qrScan'; title: string; body: string; onBack: () => void }) {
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
