import type { CSSProperties, ReactNode } from 'react';
import type { KioskConfig } from '@shared/schemas/booth';
import { Icon } from '../design-system/Icon';
import { Logo, WaveAccent } from '../design-system/Logo';

export type WelcomeLook = Pick<
  KioskConfig,
  'mode' | 'eventName' | 'welcomeTitle' | 'welcomeMessage' | 'primaryColor' | 'accentColor' | 'welcomeArtworkUrl' | 'logoUrl'
>;

function themeVars(c: WelcomeLook): CSSProperties {
  return { ['--k-primary' as string]: c.primaryColor, ['--k-accent' as string]: c.accentColor };
}

/** Customer welcome screen. Rendered full size in the kiosk and scaled down as a live preview in the admin. */
export function WelcomeScreen({
  config,
  onStart,
  onScan,
  footer,
  preview
}: {
  config: WelcomeLook;
  onStart?: () => void;
  onScan?: () => void;
  footer?: ReactNode;
  preview?: boolean;
}) {
  const hasArt = !!config.welcomeArtworkUrl;
  return (
    <div className={`welcome${hasArt ? ' welcome--art' : ''}${preview ? ' welcome--preview' : ''}`} style={themeVars(config)}>
      {hasArt && <img className="welcome__art" src={config.welcomeArtworkUrl!} alt="" draggable={false} />}
      <div className="welcome__sun" aria-hidden />
      <div className="welcome__inner">
        <div className="welcome__logos">
          <Logo size={preview ? 90 : 210} className="welcome__logo" />
          {config.logoUrl && <img className="welcome__event-logo" src={config.logoUrl} alt="" draggable={false} />}
        </div>
        {config.mode === 'event' && config.eventName && <div className="welcome__event">{config.eventName}</div>}
        <h1 className="welcome__title">{config.welcomeTitle}</h1>
        {config.welcomeMessage && <p className="welcome__message">{config.welcomeMessage}</p>}
        <div className="welcome__actions">
          <button type="button" className="kbtn kbtn--primary" onClick={onStart} tabIndex={preview ? -1 : 0}>
            <Icon name="camera" size={preview ? 14 : 34} />
            Start photo session
          </button>
          {(onScan || preview) && (
            <button type="button" className="kbtn kbtn--secondary" onClick={onScan} tabIndex={preview ? -1 : 0}>
              <Icon name="qrScan" size={preview ? 14 : 34} />
              Scan Session Pass
            </button>
          )}
        </div>
      </div>
      <WaveAccent className="welcome__wave" color="var(--k-primary)" />
      {footer}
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
