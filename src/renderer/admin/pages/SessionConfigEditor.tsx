import type { QrDeliveryConfig, RetentionConfig, SessionConfig } from '@shared/schemas/sessionConfig';
import { NumberField, Toggle } from '../../design-system/components';

type Errors = Record<string, string>;

/** Reusable editor for photo session rules (Tourist Mode settings and each event). */
export function SessionConfigEditor({
  value,
  onChange,
  errors = {},
  prefix = 'sessionConfig',
  photosByLayout = false
}: {
  value: SessionConfig;
  onChange: (v: SessionConfig) => void;
  errors?: Errors;
  prefix?: string;
  /** The design's layout sets the number of photos, so "Photos to take" does not apply. */
  photosByLayout?: boolean;
}) {
  const set = <K extends keyof SessionConfig>(k: K, v: SessionConfig[K]) => onChange({ ...value, [k]: v });
  const err = (k: string) => errors[`${prefix}.${k}`];
  return (
    <div className="stack">
      <div className="form-grid form-grid--3">
        {!photosByLayout && <NumberField
          label="Photos to take"
          value={value.shotsToTake}
          onValue={(n) => set('shotsToTake', n)}
          min={1}
          max={8}
          hint="Guests pick their favourites for the design's photo spots and arrange them. A design with more spots takes one photo per spot."
          error={err('shotsToTake')}
        />}
        <NumberField label="Countdown" value={value.countdownSeconds} onValue={(n) => set('countdownSeconds', n)} min={1} max={15} suffix="seconds" error={err('countdownSeconds')} />
        <NumberField label="Pause between photos" value={value.captureIntervalSeconds} onValue={(n) => set('captureIntervalSeconds', n)} min={0} max={30} suffix="seconds" error={err('captureIntervalSeconds')} />
        <NumberField label="Prints per session" value={value.printQuantity} onValue={(n) => set('printQuantity', n)} min={0} max={10} hint="0–10. With two strips per sheet, 1 and 2 use the same paper." error={err('printQuantity')} />
        <NumberField
          label="Maximum retakes"
          value={value.retakesAllowed ? value.maxRetakes : 0}
          onValue={(n) => set('maxRetakes', n)}
          min={0}
          max={5}
          hint={value.retakesAllowed ? '0–5 per session' : 'Turn on retakes to set this'}
          error={err('maxRetakes')}
        />
      </div>
      <div className="toggle-list">
        <Toggle label="Allow retakes" description="Customers can redo a photo before the final artwork is made" checked={value.retakesAllowed} onChange={(v) => onChange({ ...value, retakesAllowed: v, maxRetakes: v ? Math.max(1, value.maxRetakes) : 0 })} />
        <Toggle label="Mirror the live preview" description="Feels natural, like a mirror. Saved photos are never mirrored." checked={value.mirrorPreview} onChange={(v) => set('mirrorPreview', v)} />
        <Toggle label="Print automatically" description="Send to the printer as soon as the artwork is ready (needs a printer set up in Print Manager)" checked={value.autoPrint} onChange={(v) => set('autoPrint', v)} />
      </div>
    </div>
  );
}

export function DeliveryEditor({ value, onChange, errors = {}, prefix }: { value: QrDeliveryConfig; onChange: (v: QrDeliveryConfig) => void; errors?: Errors; prefix: string }) {
  const set = <K extends keyof QrDeliveryConfig>(k: K, v: QrDeliveryConfig[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="stack">
      <div className="toggle-list">
        <Toggle label="Photo Collection QR code" description="Show a QR code after each session so guests can download their photos" checked={value.enabled} onChange={(v) => set('enabled', v)} />
        <Toggle label="Include final designed artwork" description="A smaller JPEG copy of the finished print" checked={value.includeFinalArtwork} onChange={(v) => set('includeFinalArtwork', v)} disabled={!value.enabled} />
        <Toggle label="Include original photos" description="Not available yet: originals stay on the booth to save online storage" checked={false} onChange={() => {}} disabled />
      </div>
      <div className="form-grid form-grid--3">
        <NumberField label="Download link expires after" hint="Online copies are deleted when the link expires (shorter of this and cloud retention)" value={value.linkExpiryDays} onValue={(n) => set('linkExpiryDays', n)} min={1} max={365} suffix="days" error={errors[`${prefix}.linkExpiryDays`]} />
      </div>
    </div>
  );
}

export function RetentionEditor({ value, onChange, errors = {}, prefix }: { value: RetentionConfig; onChange: (v: RetentionConfig) => void; errors?: Errors; prefix: string }) {
  return (
    <div className="form-grid form-grid--3">
      <NumberField
        label="Keep photos on this booth"
        value={value.localRetentionDays}
        onValue={(n) => onChange({ ...value, localRetentionDays: n })}
        min={0}
        max={3650}
        hint="Days. 0 keeps them until you delete them."
        error={errors[`${prefix}.localRetentionDays`]}
      />
      <NumberField
        label="Keep photos in cloud delivery"
        value={value.cloudRetentionDays}
        onValue={(n) => onChange({ ...value, cloudRetentionDays: n })}
        min={1}
        max={3650}
        suffix="days"
        error={errors[`${prefix}.cloudRetentionDays`]}
      />
    </div>
  );
}
