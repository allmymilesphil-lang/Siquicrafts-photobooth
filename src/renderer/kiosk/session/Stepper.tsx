import { Icon } from '../../design-system/Icon';

/** How many sets of prints: − 2 strips + */
export function Stepper({ label, value, max, disabled = false, onChange }: { label: string; value: number; max: number; disabled?: boolean; onChange: (n: number) => void }) {
  return (
    <div className="stepper" role="group" aria-label="How many">
      <button type="button" className="ks__back" aria-label="Fewer" disabled={disabled || value <= 1} onClick={() => onChange(value - 1)}>
        <span aria-hidden>−</span>
      </button>
      <strong aria-live="polite">{label}</strong>
      <button type="button" className="ks__back" aria-label="More" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
        <Icon name="plus" size={30} />
      </button>
    </div>
  );
}
