import { useState } from 'react';
import { api } from '../lib/api';
import { Icon } from '../design-system/Icon';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const;

/** Staff-only PIN entry to leave the kiosk. The PIN is checked in the main process; nothing is stored here. */
export function PinPad({ onClose }: { onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      const r = await api('kiosk:exit', { pin });
      if (!r.ok) {
        setMsg('Incorrect PIN');
        setPin('');
      }
    } catch {
      setMsg('Could not check the PIN');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pinpad-backdrop" role="dialog" aria-modal="true" aria-label="Staff exit">
      <div className="pinpad">
        <div className="pinpad__head">
          <Icon name="lock" size={22} />
          <span>Staff exit</span>
          <button type="button" className="pinpad__close" onClick={onClose} aria-label="Cancel">
            <Icon name="x" size={22} />
          </button>
        </div>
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
          Exit to admin
        </button>
      </div>
    </div>
  );
}
