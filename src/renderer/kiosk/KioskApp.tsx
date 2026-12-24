import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { api, ApiError, onStateChanged } from '../lib/api';
import { Icon } from '../design-system/Icon';
import { Logo } from '../design-system/Logo';
import { beep } from './sound';
import { samplePrint } from './samplePrint';
import { guestTheme } from './guestTheme';
import { WelcomeScreen } from './WelcomeScreen';
import { PinPad } from './PinPad';
import { SessionFlow } from './session/SessionFlow';
import { PassScan } from './PassScan';
import { useSwipeScroll } from './useSwipeScroll';
import type { InterruptedSession, ResumedSession } from '@shared/schemas/session';
import type { KioskPass } from '@shared/schemas/customerApp';

type Screen = 'welcome' | 'start' | 'scan';

/** Seconds a guest has to answer "Are you still there?" before the booth starts over. */
const STILL_THERE_SECONDS = 20;

/**
 * Customer-facing kiosk: welcome screen, the photo session (Phase 3), inactivity reset and the PIN-protected staff exit.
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
  /** Pictures of the designs on offer, for the welcome screen. */
  const [designs, setDesigns] = useState<string[]>([]);
  const [largeText, setLargeText] = useState(false);
  /** Off or on by this guest; null = as set in the admin (on when the booth has a voice). */
  const [soundChoice, setSoundChoice] = useState<boolean | null>(null);
  const sound = soundChoice ?? config?.voice ?? false;
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [resumed, setResumed] = useState<ResumedSession | null>(null);
  const declined = useRef(new Set<string>());
  const taps = useRef<number[]>([]);
  const resetIdle = useRef<() => void>(() => {});

  const load = useCallback(async () => {
    try {
      setConfig(await api('kiosk:config'));
      const list = await api('kiosk:templates', { productId: null }).catch(() => []);
      const pictures = await Promise.all(list.slice(0, 3).map((t, i) => samplePrint(t, (['couple', 'barkada', 'family'] as const)[i]!)));
      setDesigns(pictures.filter((p) => p !== null));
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
  const idleSeconds = config?.inactivityTimeoutSeconds;
  useEffect(() => {
    if (!idleSeconds) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      setStillThere(false);
      timer = setTimeout(() => {
        setExitOpen(false);
        if (screen === 'start') setStillThere(true);
        else setScreen('welcome');
      }, idleSeconds * 1000);
    };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    resetIdle.current = reset;
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [idleSeconds, screen]);

  // Each time the welcome screen shows, look for a session that was cut short.
  useEffect(() => {
    if (screen !== 'welcome') return;
    let on = true;
    const check = () =>
      void api('kiosk:interrupted')
        .then((s) => on && setInterrupted(s && (s.paid || !declined.current.has(s.sessionId)) ? s : null))
        .catch(() => {});
    check();
    // The offer goes away by itself once it is too old.
    const t = setInterval(check, 60_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [screen]);

  useSwipeScroll();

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

  /** Five quick taps in the top left corner. Taps on a button there (Back, Undo) belong to the guest and don't count. */
  const secretTap = (e: ReactPointerEvent) => {
    if (e.clientX > 90 || e.clientY > 90 || (e.target as Element).closest('button:not(.kiosk-secret)')) return;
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
    setResumed(null);
    setInterrupted(null);
    setStillThere(false);
    setLargeText(false);
    setSoundChoice(null);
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
    <div className={`kiosk${config.hideCursor ? ' kiosk--no-cursor' : ''}${largeText ? ' kiosk--large' : ''}`} style={guestTheme(config)} onPointerDownCapture={secretTap}>
      {screen === 'welcome' && !interrupted && (
        <WelcomeScreen
          config={config}
          designs={designs}
          onStart={() => {
            setPass(null);
            setScreen('start');
          }}
          onScan={config.customerAppEnabled ? () => setScreen('scan') : undefined}
          footer={config.showConsentNotice ? <p className="welcome__consent">{config.consentNotice}</p> : null}
          tools={
            <>
              <button type="button" aria-pressed={largeText} onClick={() => setLargeText(!largeText)}>
                Larger text
              </button>
              <button
                type="button"
                aria-pressed={sound}
                onClick={() => {
                  setSoundChoice(!sound);
                  if (!sound) beep(660);
                }}
              >
                Sound {sound ? 'on' : 'off'}
              </button>
            </>
          }
        />
      )}
      {screen === 'start' && <SessionFlow config={config} onExit={backToWelcome} keepAlive={() => resetIdle.current()} pass={pass} resumeId={resumeId} resumed={resumed} sound={sound} />}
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
            icon="qrScan"
            title="Session Pass scanning is not set up yet"
            body="Please tap Start to design your strip here."
            onBack={backToWelcome}
          />
        ))}

      {screen === 'welcome' && interrupted && (
        <ContinueSession
          session={interrupted}
          onContinue={(r) => {
            setPass(null);
            setResumed(r);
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
      {stillThere && screen === 'start' && <StillThere onStay={() => resetIdle.current()} onLeave={backToWelcome} />}

      <button type="button" className="kiosk-secret" aria-label="Staff" tabIndex={-1} />
      {exitOpen && <PinPad onClose={() => setExitOpen(false)} />}
    </div>
  );
}

/** Shown after a crash, power cut or camera problem. Never shows the photos: the next person may not be the same guest. */
function ContinueSession({ session, onContinue, onDecline }: { session: InterruptedSession; onContinue: (paid: ResumedSession | null) => void; onDecline: () => void }) {
  const n = session.photosTaken;
  const [pin, setPin] = useState(false);
  return (
    <div className="kscreen">
      <div className="kscreen__icon">
        <Icon name="camera" size={64} />
      </div>
      <h1 className="kscreen__title">Were you in the middle of a session?</h1>
      <p className="kscreen__body">
        {n === 0 ? 'Your payment is safe.' : n >= session.photosTotal ? 'All the photos are safe.' : `The first ${n === 1 ? 'photo is' : `${n} photos are`} safe.`}
      </p>
      <div className="kscreen__actions">
        <button type="button" className="kbtn kbtn--primary" onClick={() => (session.paid ? setPin(true) : onContinue(null))}>
          <Icon name="check" size={30} /> Yes, continue
        </button>
        <button type="button" className="kbtn kbtn--secondary" onClick={onDecline}>
          No, not mine
        </button>
      </div>
      {pin && (
        <PinPad
          title="Staff: paid session"
          action="Continue"
          onClose={() => setPin(false)}
          check={async (p) => {
            onContinue(await api('kiosk:resumeSession', { sessionId: session.sessionId, pin: p }));
            return true;
          }}
        />
      )}
    </div>
  );
}

function StillThere({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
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
    <div className="still" role="alertdialog" aria-modal="true" aria-label="Are you still there?">
      <div className="still__box">
        <h2 className="ks__h2">Are you still there?</h2>
        <p className="ks__body">
          The booth starts over in <strong>{left}</strong> second{left === 1 ? '' : 's'}.
        </p>
        <button type="button" className="kbtn kbtn--primary" onClick={onStay}>
          <Icon name="check" size={30} /> Yes, I'm here
        </button>
      </div>
    </div>
  );
}

function NotYet({ icon, title, body, onBack }: { icon: 'qrScan'; title: string; body: string; onBack: () => void }) {
  return (
    <div className="kscreen">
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
