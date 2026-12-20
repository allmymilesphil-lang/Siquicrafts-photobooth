import { useState } from 'react';
import { Icon } from '../../design-system/Icon';

const ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
const EXTRA = ['.', ',', '!', '?', "'", '&', '-', '@'];

/**
 * Touch keyboard for the booth screen. macOS does not show an on-screen keyboard for touch monitors,
 * so the kiosk brings its own. A physical keyboard also works in the text box.
 */
export function OnScreenKeyboard({
  label,
  value,
  maxLength,
  onChange,
  onDone
}: {
  label: string;
  value: string;
  maxLength: number;
  onChange: (v: string) => void;
  onDone: () => void;
}) {
  const [shift, setShift] = useState(value.length === 0);
  const type = (ch: string) => {
    if (value.length >= maxLength) return;
    const next = value + (shift ? ch.toUpperCase() : ch.toLowerCase());
    onChange(next);
    if (shift) setShift(false);
  };
  const del = () => onChange(value.slice(0, -1));
  return (
    <div className="osk-backdrop">
      <div className="osk" role="dialog" aria-label={label}>
        <div className="osk__head">
          <label className="osk__field">
            <span>{label}</span>
            <input
              value={value}
              maxLength={maxLength}
              inputMode="none"
              autoFocus
              onChange={(e) => onChange(e.target.value.slice(0, maxLength))}
              onKeyDown={(e) => e.key === 'Enter' && onDone()}
            />
          </label>
          <span className="osk__count">
            {value.length}/{maxLength}
          </span>
        </div>
        <div className="osk__keys">
          {ROWS.map((row, r) => (
            <div key={r} className="osk__row">
              {[...row].map((k) => (
                <button key={k} type="button" className="osk__key" onPointerDown={(e) => (e.preventDefault(), type(k))}>
                  {/\d/.test(k) ? k : shift ? k : k.toLowerCase()}
                </button>
              ))}
              {r === 3 && (
                <button type="button" className="osk__key osk__key--wide" aria-label="Delete" onPointerDown={(e) => (e.preventDefault(), del())}>
                  <Icon name="back" size={26} />
                </button>
              )}
            </div>
          ))}
          <div className="osk__row">
            <button type="button" className={`osk__key osk__key--wide${shift ? ' is-on' : ''}`} onPointerDown={(e) => (e.preventDefault(), setShift(!shift))}>
              Shift
            </button>
            {EXTRA.map((k) => (
              <button key={k} type="button" className="osk__key" onPointerDown={(e) => (e.preventDefault(), type(k))}>
                {k}
              </button>
            ))}
          </div>
          <div className="osk__row">
            <button type="button" className="osk__key osk__key--space" onPointerDown={(e) => (e.preventDefault(), type(' '))}>
              Space
            </button>
            <button type="button" className="osk__key osk__key--done" onClick={onDone}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
