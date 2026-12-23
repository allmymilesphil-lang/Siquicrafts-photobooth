import { useCallback, useEffect, useRef, useState } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { api, ApiError, onStateChanged } from '../lib/api';
import { Icon } from '../design-system/Icon';
import { Logo } from '../design-system/Logo';
import { WelcomeScreen } from './WelcomeScreen';
import { PinPad } from './PinPad';
import { SessionFlow } from './session/SessionFlow';
import { PassScan } from './PassScan';
import type { InterruptedSession } from '@shared/schemas/session';
import type { KioskPass } from '@shared/schemas/customerApp';

type Screen = 'welcome' | 'start' | 'scan';

/** Seconds a guest has to answer "Are you still there?" before the booth starts over. */
const STILL_THERE_SECONDS = 20;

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
  const [stillThere, setStillThere] = useState(false);
  /** An unfinished session to continue after a crash, power cut or camera problem. */
  const [interrupted, setInterrupted] = useState<InterruptedSession | null>(null);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const declined = useRef(new Set<string>());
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

  // Inactivity: after the configured time without touch, a session first asks "Are you still there?"; other screens
  // return to welcome straight away.
  useEffect(() => {
    if (!config) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      setStillThere(false);
      timer = setTimeout(() => {
        setExitOpen(false);
        if (screen === 'start') setStillThere(true);
        else setScreen('welcome');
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

  // Each time the welcome screen shows, look for a session that was cut short.
  useEffect(() => {
    if (screen !== 'welcome') return;
    let on = true;
    const check = () =>
      void api('kiosk:interrupted')
        .then((s) => on && setInterrupted(s && !declined.current.has(s.sessionId) ? s : null))
        .catch(() => {});
    check();
    // The offer goes away by itself once it is too old.
    const t = setInterval(check, 60_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [screen]);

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
    setResumeId(null);
    setInterrupted(null);
    setStillThere(false);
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
      {screen === 'welcome' && !interrupted && (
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
      {screen === 'start' && <SessionFlow config={config} onExit={backToWelcome} keepAlive={() => resetIdle.current()} pass={pass} resumeId={resumeId} />}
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

      {screen === 'welcome' && interrupted && (
        <ContinueSession
          config={config}
          session={interrupted}
          onContinue={() => {
            setPass(null);
            setResumeId(interrupted.sessionId);
            setInterrupted(null);
            setScreen('start');
          }}
          onDecline={() => {
            declined.current.add(interrupted.sessionId);
            setInterrupted(null);
          }}
        />
      )}
      {stillThere && screen === 'start' && <StillThere config={config} onStay={() => resetIdle.current()} onLeave={backToWelcome} />}

      <button type="button" className="kiosk-secret" aria-label="Staff" onPointerDown={secretTap} />
      {exitOpen && <PinPad onClose={() => setExitOpen(false)} />}
    </div>
  );
}

/** Shown after a crash, power cut or camera problem. Never shows the photos: the next person may not be the same guest. */
function ContinueSession({ config, session, onContinue, onDecline }: { config: KioskConfig; session: InterruptedSession; onContinue: () => void; onDecline: () => void }) {
  const n = session.photosTaken;
  return (
    <div className="kscreen" style={{ ['--k-primary' as string]: config.primaryColor, ['--k-accent' as string]: config.accentColor }}>
      <div className="kscreen__icon">
        <Icon name="camera" size={64} />
      </div>
      <h1 className="kscreen__title">Were you in the middle of a session?</h1>
      <p className="kscreen__body">
        The booth was interrupted. {n >= session.photosTotal ? 'All the photos are safe.' : `The first ${n === 1 ? 'photo is' : `${n} photos are`} safe.`} If they are yours, you can carry on from there.
      </p>
      <div className="kscreen__actions">
        <button type="button" className="kbtn kbtn--primary" onClick={onContinue}>
          <Icon name="check" size={30} /> Yes, continue
        </button>
        <button type="button" className="kbtn kbtn--secondary" onClick={onDecline}>
          No, not mine
        </button>
      </div>
    </div>
  );
}

function StillThere({ config, onStay, onLeave }: { config: KioskConfig; onStay: () => void; onLeave: () => void }) {
  const [left, setLeft] = useState(STILL_THERE_SECONDS);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    const end = Date.now() + STILL_THERE_SECONDS * 1000;
    const t = setInterval(() => {
      const s = Math.ceil((end - Date.now()) / 1000);
      setLeft(Math.max(0, s));
      if (s <= 0) {
        clearInterval(t);
        leave.current();
      }
    }, 250);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="still" role="alertdialog" aria-modal="true" aria-label="Are you still there?" style={{ ['--k-primary' as string]: config.primaryColor, ['--k-accent' as string]: config.accentColor }}>
      <div className="still__box">
        <h2 className="ks__h2">Are you still there?</h2>
        <p className="ks__body">
          The booth starts over in <strong>{left}</strong> second{left === 1 ? '' : 's'}, and unfinished photos are deleted.
        </p>
        <button type="button" className="kbtn kbtn--primary" onClick={onStay}>
          <Icon name="check" size={30} /> Yes, I'm here
        </button>
      </div>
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
