import type { ReactNode } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { Icon } from '../design-system/Icon';
import { Logo } from '../design-system/Logo';
import { IslandScene } from './IslandScene';
import { guestTheme } from './guestTheme';

export type WelcomeLook = Pick<
  KioskConfig,
  'mode' | 'eventName' | 'welcomeTitle' | 'welcomeMessage' | 'primaryColor' | 'accentColor' | 'welcomeArtworkUrl' | 'logoUrl'
>;

/** Customer welcome screen. Rendered full size in the kiosk and scaled down as a live preview in the admin. */
export function WelcomeScreen({
  config,
  designs = [],
  onStart,
  onScan,
  footer,
  tools,
  preview
}: {
  config: WelcomeLook;
  /** Pictures of designs guests can choose now. Up to three hang on the line. */
  designs?: string[];
  onStart?: () => void;
  onScan?: () => void;
  footer?: ReactNode;
  tools?: ReactNode;
  preview?: boolean;
}) {
  const art = config.welcomeArtworkUrl;
  // Three on the line looks best; with fewer designs, the first hangs in the middle.
  const hang = designs.length >= 3 ? designs.slice(0, 3) : designs.length === 2 ? [designs[0]!, designs[1]!] : designs.slice(0, 1);
  const showLine = preview || hang.length > 0;
  return (
    <div className={`welcome${art ? ' welcome--art' : ''}${showLine ? '' : ' welcome--center'}${preview ? ' welcome--preview' : ''}`} style={guestTheme(config)}>
      {art ? (
        <img className="welcome__art" src={art} alt="" draggable={false} />
      ) : (
        <IslandScene />
      )}
      {showLine && (
        <div className={`welcome__line welcome__line--${preview ? 3 : hang.length}`} aria-hidden>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <path d="M0 14Q50 62 100 10" fill="none" stroke="#7a4a2a" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
          {preview
            ? [0, 1, 2].map((i) => (
                <span key={i} className="welcome__print welcome__print--blank">
                  <i />
                  <i />
                  <i />
                </span>
              ))
            : hang.map((src, i) => (
                <span key={i} className="welcome__print">
                  <img src={src} alt="" draggable={false} />
                </span>
              ))}
        </div>
      )}
      <div className="welcome__inner">
        <div className="welcome__logos">
          <Logo size={preview ? 90 : 210} className="welcome__logo" />
          {config.logoUrl && <img className="welcome__event-logo" src={config.logoUrl} alt="" draggable={false} />}
        </div>
        {config.mode === 'event' && config.eventName && <div className="welcome__event">{config.eventName}</div>}
        <h1 className="welcome__title">{config.welcomeTitle}</h1>
        {config.welcomeMessage && <p className="welcome__message">{config.welcomeMessage}</p>}
        <div className="welcome__actions">
          <button type="button" className="kbtn kbtn--hot" onClick={onStart} tabIndex={preview ? -1 : 0}>
            <Icon name="camera" size={preview ? 14 : 34} /> Start
          </button>
          {(onScan || preview) && (
            <button type="button" className="kbtn kbtn--secondary" onClick={onScan} tabIndex={preview ? -1 : 0}>
              <Icon name="qrScan" size={preview ? 14 : 34} /> Scan Session Pass
            </button>
          )}
        </div>
      </div>
      {footer}
      {tools && <div className="welcome__tools">{tools}</div>}
    </div>
  );
}

export function WelcomePreview({ config }: { config: WelcomeLook }) {
  return (
    <div className="welcome-preview" aria-label="Welcome screen preview">
      <WelcomeScreen config={config} preview />
    </div>
  );
}
