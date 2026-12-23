import type { ReactNode } from 'react';
import { Icon } from '../design-system/Icon';
import { Logo } from '../design-system/Logo';

/** The top of a guest screen: back, title, logo. */
export function GuestTop({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  return (
    <header className="ks__head">
      <button type="button" className="ks__back" onClick={onBack} aria-label="Back">
        <Icon name="back" size={34} />
      </button>
      <h1 className="ks__title">{title}</h1>
      {children}
      <Logo size={96} className="ks__logo" />
    </header>
  );
}
