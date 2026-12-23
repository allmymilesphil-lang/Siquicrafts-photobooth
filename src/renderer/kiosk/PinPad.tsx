import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { Icon } from '../design-system/Icon';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const;

/**
 * Staff-only PIN entry: to leave the kiosk, or with `check` to confirm something else. The PIN is checked in the main
 * process; nothing is stored here.
 */
export function PinPad({
  onClose,
  title = 'Staff exit',
  action = 'Exit to admin',
  check,
  children
}: {
  onClose: () => void;
  title?: string;
  action?: string;
  /** Resolves to false when the PIN is wrong. */
  check?: (pin: string) => Promise<boolean>;
  children?: ReactNode;
}) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  const press = (k: (typeof KEYS)[number]) => {
    setMsg(null);
    if (k === 'clear') setPin('');
    else if (k === 'back') setPin((p) => p.slice(0, -1));
    else setPin((p) => (p.length < 8 ? p + k : p));
  };

  const submit = async () => {
    if (pin.length < 4) return;
    setBusy(true);
    try {
      const ok = check ? await check(pin) : (await api('kiosk:exit', { pin })).ok;
      if (!ok) {
        setMsg('Incorrect PIN');
        setPin('');
      }
    } catch (e) {
      setMsg(check && e instanceof ApiError ? e.message : 'Could not check the PIN');
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  // A keyboard also works: digits, Backspace, Enter to submit, Escape to cancel.
  const keys = useRef({ press, submit, onClose });
  keys.current = { press, submit, onClose };
  useEffect(() => {
    if (forgot) return;
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (/^[0-9]$/.test(e.key)) k.press(e.key as (typeof KEYS)[number]);
      else if (e.key === 'Backspace') k.press('back');
      else if (e.key === 'Enter') void k.submit();
      else if (e.key === 'Escape') k.onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [forgot]);

  if (forgot) return <AccountExit onClose={onClose} onBack={() => setForgot(false)} />;

  return (
    <div className="pinpad-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="pinpad">
        <div className="pinpad__head">
          <Icon name="lock" size={22} />
          <span>{title}</span>
          <button type="button" className="pinpad__close" onClick={onClose} aria-label="Cancel">
            <Icon name="x" size={22} />
          </button>
        </div>
        {children}
        <div className="pinpad__dots" aria-live="polite">
          {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
            <span key={i} className={i < pin.length ? 'on' : ''} />
          ))}
        </div>
        <div className="pinpad__msg">{msg ?? '\u00a0'}</div>
        <div className="pinpad__grid">
          {KEYS.map((k) => (
            <button key={k} type="button" className={`pinkey${k.length > 1 ? ' pinkey--fn' : ''}`} onClick={() => press(k)}>
              {k === 'back' ? <Icon name="back" size={22} /> : k === 'clear' ? 'Clear' : k}
            </button>
          ))}
        </div>
        <button type="button" className="kbtn kbtn--primary pinpad__go" disabled={pin.length < 4 || busy} onClick={() => void submit()}>
          {action}
        </button>
        {!check && (
          <button type="button" className="pinpad__link" onClick={() => setForgot(true)}>
            Forgot PIN? Sign in with the owner account
          </button>
        )}
      </div>
    </div>
  );
}

/** Forgotten PIN: an owner leaves with their admin username and password (checked in the main process). */
function AccountExit({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api('kiosk:exitWithAccount', { username, password });
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : 'Could not check the account');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pinpad-backdrop" role="dialog" aria-modal="true" aria-label="Staff exit">
      <form
        className="pinpad"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="pinpad__head">
          <Icon name="lock" size={22} />
          <span>Forgot PIN</span>
          <button type="button" className="pinpad__close" onClick={onClose} aria-label="Cancel">
            <Icon name="x" size={22} />
          </button>
        </div>
        <p className="pinpad__hint">Sign in with the owner account. You can set a new PIN in Settings.</p>
        <label className="pinpad__field">
          <span>Username</span>
          <input autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="pinpad__field">
          <span>Password</span>
          <input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <div className="pinpad__msg">{msg ?? '\u00a0'}</div>
        <button type="submit" className="kbtn kbtn--primary pinpad__go" disabled={!username.trim() || !password || busy}>
          Exit to admin
        </button>
        <button type="button" className="pinpad__link" onClick={onBack}>
          Use the PIN instead
        </button>
      </form>
    </div>
  );
}
