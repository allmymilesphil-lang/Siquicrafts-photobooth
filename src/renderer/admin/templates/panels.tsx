import type { ReactNode } from 'react';
import { pxToMm } from '@shared/schemas/printFormat';
import {
  FITS,
  IMAGE_ROLES,
  PHOTO_FILTER_LABEL,
  PHOTO_FILTERS,
  PHOTO_MASKS,
  TEMPLATE_FONTS,
  TEXT_BINDINGS,
  type Layer,
  type TemplateLayout,
  type TemplatePermissions,
  type TextLayer
} from '@shared/schemas/template';
import { Badge, Button, ColorField, NumberField, SelectField, TextAreaField, Toggle } from '../../design-system/components';
import { Icon, type IconName } from '../../design-system/Icon';

const TYPE_ICON: Record<Layer['type'], IconName> = { photo: 'camera', image: 'image', text: 'edit', shape: 'products' };

export const BINDING_LABEL: Record<TextLayer['binding'], string> = {
  static: 'Fixed text',
  customerName: 'Customer name',
  personalMessage: 'Personal message',
  date: 'Session date',
  eventName: 'Event name'
};
const FONT_LABEL: Record<(typeof TEMPLATE_FONTS)[number], string> = {
  'Plus Jakarta Sans Variable': 'Plus Jakarta Sans',
  'Fraunces Variable': 'Fraunces',
  'Dancing Script Variable': 'Dancing Script',
  'Bebas Neue': 'Bebas Neue'
};

/* ---------------- Layers ---------------- */
export function LayersPanel({
  layers,
  selectedId,
  onSelect,
  onChange,
  onMove,
  onDelete,
  onDuplicate
}: {
  layers: Layer[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChange: (id: string, patch: Partial<Layer>) => void;
  onMove: (id: string, dir: 1 | -1) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
}) {
  const top = [...layers].reverse();
  return (
    <div className="layers">
      {top.length === 0 && <p className="field__hint">No layers yet. Add a photo placeholder, text or artwork.</p>}
      {top.map((l, i) => (
        <div key={l.id} className={`layer-row${l.id === selectedId ? ' is-selected' : ''}`} onClick={() => onSelect(l.id)}>
          <Icon name={TYPE_ICON[l.type]} size={16} />
          <span className="layer-row__name">{l.name}</span>
          <div className="layer-row__actions" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="icon-btn" title="Move up" aria-label={`Move ${l.name} up`} disabled={i === 0} onClick={() => onMove(l.id, 1)}>
              ▲
            </button>
            <button type="button" className="icon-btn" title="Move down" aria-label={`Move ${l.name} down`} disabled={i === top.length - 1} onClick={() => onMove(l.id, -1)}>
              ▼
            </button>
            <button type="button" className={`icon-btn${l.visible ? '' : ' is-off'}`} title={l.visible ? 'Hide' : 'Show'} aria-label={`${l.visible ? 'Hide' : 'Show'} ${l.name}`} onClick={() => onChange(l.id, { visible: !l.visible })}>
              {l.visible ? '◉' : '○'}
            </button>
            <button type="button" className={`icon-btn${l.locked ? ' is-on' : ''}`} title={l.locked ? 'Unlock' : 'Lock'} aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`} onClick={() => onChange(l.id, { locked: !l.locked })}>
              <Icon name="lock" size={13} />
            </button>
          </div>
        </div>
      ))}
      {selectedId && (
        <div className="row" style={{ marginTop: 8 }}>
          <Button size="sm" variant="ghost" icon="copy" onClick={() => onDuplicate(selectedId)}>
            Duplicate
          </Button>
          <Button size="sm" variant="danger" icon="x" onClick={() => onDelete(selectedId)}>
            Delete
          </Button>
        </div>
      )}
    </div>
  );
}

/* ---------------- Properties ---------------- */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="prop-section">
      <h3 className="prop-section__title">{title}</h3>
      {children}
    </div>
  );
}

export function PropertiesPanel({ layer, layout, onChange }: { layer: Layer; layout: TemplateLayout; onChange: (patch: Partial<Layer>) => void }) {
  const mm = (px: number) => `${pxToMm(px, layout.dpi).toFixed(1)} mm`;
  const num = (label: string, key: 'x' | 'y' | 'w' | 'h', min: number, max: number) => (
    <NumberField label={label} value={Math.round(layer[key])} onValue={(n) => onChange({ [key]: n } as Partial<Layer>)} min={min} max={max} hint={mm(layer[key])} />
  );
  return (
    <div className="props">
      <Section title="Layer">
        <div className="field">
          <label className="field__label" htmlFor="layer-name">
            Name
          </label>
          <input id="layer-name" className="input" value={layer.name} maxLength={60} onChange={(e) => onChange({ name: e.target.value || 'Layer' })} />
        </div>
      </Section>
      <Section title="Position and size (pixels at print resolution)">
        <div className="form-grid">
          {num('X', 'x', -layout.bleedPx - 5000, layout.widthPx + 5000)}
          {num('Y', 'y', -layout.bleedPx - 5000, layout.heightPx + 5000)}
          {num('Width', 'w', 4, 20000)}
          {num('Height', 'h', 4, 20000)}
          <NumberField label="Rotation" value={Math.round(layer.rotation)} onValue={(n) => onChange({ rotation: n })} min={-360} max={360} suffix="degrees" />
          <NumberField label="Opacity" value={Math.round(layer.opacity * 100)} onValue={(n) => onChange({ opacity: n / 100 })} min={0} max={100} suffix="%" />
        </div>
      </Section>

      {layer.type === 'photo' && (
        <Section title="Photo placeholder">
          <div className="form-grid">
            <NumberField label="Capture order" value={layer.captureIndex} onValue={(n) => onChange({ captureIndex: n })} min={1} max={8} hint="Which photo fills this slot (1 = first)" />
            <SelectField label="Fit" value={layer.fit} onChange={(e) => onChange({ fit: e.target.value as 'cover' })} options={FITS.map((f) => ({ value: f, label: f === 'cover' ? 'Fill and crop' : 'Fit whole photo' }))} />
            <SelectField label="Shape" value={layer.mask} onChange={(e) => onChange({ mask: e.target.value as 'rect' })} options={PHOTO_MASKS.map((m) => ({ value: m, label: m === 'rect' ? 'Rectangle' : m === 'rounded' ? 'Rounded' : 'Circle / oval' }))} />
            <NumberField label="Corner radius" value={layer.cornerRadius} onValue={(n) => onChange({ cornerRadius: n })} min={0} max={2000} hint={mm(layer.cornerRadius)} />
            <ColorField label="Placeholder color" value={layer.placeholderColor} onValue={(v) => onChange({ placeholderColor: v })} />
          </div>
        </Section>
      )}

      {layer.type === 'image' && (
        <Section title="Artwork">
          <div className="form-grid">
            <SelectField label="Role" value={layer.role} onChange={(e) => onChange({ role: e.target.value as 'overlay' })} options={IMAGE_ROLES.map((r) => ({ value: r, label: r[0]!.toUpperCase() + r.slice(1) }))} />
            <SelectField
              label="Fit"
              value={layer.fit}
              onChange={(e) => onChange({ fit: e.target.value as 'cover' })}
              options={[
                { value: 'stretch', label: 'Stretch to box' },
                { value: 'cover', label: 'Fill and crop' },
                { value: 'contain', label: 'Fit inside' }
              ]}
            />
          </div>
        </Section>
      )}

      {layer.type === 'text' && (
        <Section title="Text">
          <div className="stack stack--tight">
            <SelectField label="Content" value={layer.binding} onChange={(e) => onChange({ binding: e.target.value as 'static' })} options={TEXT_BINDINGS.map((b) => ({ value: b, label: BINDING_LABEL[b] }))} />
            {layer.binding !== 'date' && (
              <TextAreaField
                label={layer.binding === 'static' ? 'Text' : 'Sample text (shown until the customer enters theirs)'}
                value={layer.text}
                maxLength={200}
                onChange={(e) => onChange({ text: e.target.value })}
              />
            )}
            <div className="form-grid">
              <SelectField label="Font" value={layer.fontFamily} onChange={(e) => onChange({ fontFamily: e.target.value as TextLayer['fontFamily'] })} options={TEMPLATE_FONTS.map((f) => ({ value: f, label: FONT_LABEL[f] }))} />
              <NumberField label="Size" value={Math.round(layer.fontSize)} onValue={(n) => onChange({ fontSize: n })} min={6} max={2000} hint={`${((layer.fontSize / layout.dpi) * 72).toFixed(0)} pt`} />
              <SelectField
                label="Weight"
                value={String(layer.fontWeight)}
                onChange={(e) => onChange({ fontWeight: Number(e.target.value) })}
                options={[300, 400, 500, 600, 700, 800].map((w) => ({ value: String(w), label: String(w) }))}
              />
              <SelectField label="Align" value={layer.align} onChange={(e) => onChange({ align: e.target.value as 'left' })} options={['left', 'center', 'right'].map((a) => ({ value: a, label: a[0]!.toUpperCase() + a.slice(1) }))} />
              <ColorField label="Color" value={layer.color} onValue={(v) => onChange({ color: v })} />
              <NumberField label="Letter spacing" value={layer.letterSpacing} onValue={(n) => onChange({ letterSpacing: n })} min={0} max={200} suffix="px" />
            </div>
            <Toggle label="Italic" checked={layer.italic} onChange={(v) => onChange({ italic: v })} />
            <Toggle label="Customer can recolor" description="Uses the template's approved color presets" checked={layer.usesCustomerColor} onChange={(v) => onChange({ usesCustomerColor: v })} />
          </div>
        </Section>
      )}

      {layer.type === 'shape' && (
        <Section title="Shape">
          <div className="form-grid">
            <SelectField label="Shape" value={layer.shape} onChange={(e) => onChange({ shape: e.target.value as 'rect' })} options={[{ value: 'rect', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }]} />
            <NumberField label="Corner radius" value={layer.cornerRadius} onValue={(n) => onChange({ cornerRadius: n })} min={0} max={2000} />
            <ColorField label="Fill" value={layer.fill} onValue={(v) => onChange({ fill: v })} />
          </div>
          <Toggle label="Customer can recolor" checked={layer.usesCustomerColor} onChange={(v) => onChange({ usesCustomerColor: v })} />
        </Section>
      )}
    </div>
  );
}

/* ---------------- Customer permissions ---------------- */
export function PermissionsPanel({
  value,
  onChange,
  layout,
  errors
}: {
  value: TemplatePermissions;
  onChange: (v: TemplatePermissions) => void;
  layout: TemplateLayout;
  errors: Record<string, string>;
}) {
  const has = (b: TextLayer['binding']) => layout.layers.some((l) => l.type === 'text' && l.binding === b);
  const recolorable = layout.layers.some((l) => (l.type === 'text' || l.type === 'shape') && l.usesCustomerColor);
  const set = (patch: Partial<TemplatePermissions>) => onChange({ ...value, ...patch });
  return (
    <div className="props">
      <table className="perm-table">
        <tbody>
          <tr>
            <td>Official artwork</td>
            <td><Badge>Locked</Badge></td>
          </tr>
          <tr>
            <td>SiquiCrafts logo</td>
            <td><Badge>Locked</Badge></td>
          </tr>
          <tr>
            <td>Print dimensions</td>
            <td><Badge>Locked</Badge></td>
          </tr>
          <tr>
            <td>Photo placeholder arrangement</td>
            <td><Badge tone="ocean">Administrator</Badge></td>
          </tr>
        </tbody>
      </table>
      <div className="stack stack--tight">
        <SelectField
          label="Customer name"
          value={value.customerName}
          onChange={(e) => set({ customerName: e.target.value as 'hidden' })}
          options={[{ value: 'hidden', label: 'Not editable' }, { value: 'editable', label: 'Editable by customer' }]}
          hint={value.customerName === 'editable' && !has('customerName') ? 'Add a text layer with content "Customer name"' : undefined}
        />
        <SelectField
          label="Personal message"
          value={value.personalMessage}
          onChange={(e) => set({ personalMessage: e.target.value as 'hidden' })}
          options={[{ value: 'hidden', label: 'Not editable' }, { value: 'editable', label: 'Editable by customer' }]}
          hint={value.personalMessage === 'editable' && !has('personalMessage') ? 'Add a text layer with content "Personal message"' : undefined}
        />
        {value.personalMessage === 'editable' && (
          <NumberField label="Message length limit" value={value.personalMessageMaxLength} onValue={(n) => set({ personalMessageMaxLength: n })} min={5} max={120} suffix="characters" />
        )}
        <SelectField
          label="Date"
          value={value.date}
          onChange={(e) => set({ date: e.target.value as 'always' })}
          options={[{ value: 'always', label: 'Always shown' }, { value: 'optional', label: 'Customer chooses' }, { value: 'hidden', label: 'Hidden' }]}
        />
        <SelectField
          label="Colors"
          value={value.colors}
          onChange={(e) => set({ colors: e.target.value as 'locked', colorPresets: e.target.value === 'presets' && value.colorPresets.length === 0 ? ['#03AE9E', '#F7931E', '#EC3F7C'] : value.colorPresets })}
          options={[{ value: 'locked', label: 'Locked' }, { value: 'presets', label: 'Approved presets only' }]}
          error={errors.colorPresets}
          hint={value.colors === 'presets' && !recolorable ? 'Mark a text or shape layer "Customer can recolor"' : undefined}
        />
        {value.colors === 'presets' && (
          <div className="presets">
            {value.colorPresets.map((c, i) => (
              <span key={i} className="preset">
                <input type="color" aria-label={`Preset ${i + 1}`} value={c} onChange={(e) => set({ colorPresets: value.colorPresets.map((x, j) => (j === i ? e.target.value.toUpperCase() : x)) })} />
                <button type="button" className="icon-btn" aria-label={`Remove preset ${i + 1}`} onClick={() => set({ colorPresets: value.colorPresets.filter((_, j) => j !== i) })}>
                  ×
                </button>
              </span>
            ))}
            {value.colorPresets.length < 8 && (
              <Button size="sm" icon="plus" onClick={() => set({ colorPresets: [...value.colorPresets, '#00265C'] })}>
                Add color
              </Button>
            )}
          </div>
        )}
        <div className="field">
          <span className="field__label">Photo filters customers may choose</span>
          <div className="checks">
            {PHOTO_FILTERS.map((f) => (
              <label key={f} className="check">
                <input
                  type="checkbox"
                  checked={value.filters.includes(f)}
                  onChange={(e) => {
                    const filters = e.target.checked ? [...value.filters, f] : value.filters.filter((x) => x !== f);
                    if (filters.length === 0) return;
                    set({ filters, defaultFilter: filters.includes(value.defaultFilter) ? value.defaultFilter : filters[0]! });
                  }}
                />
                {PHOTO_FILTER_LABEL[f]}
              </label>
            ))}
          </div>
          <span className="field__hint">Customers pick a look after taking their photos. Original photos are never changed.</span>
        </div>
        <SelectField label="Default filter" value={value.defaultFilter} onChange={(e) => set({ defaultFilter: e.target.value as 'original' })} options={value.filters.map((f) => ({ value: f, label: PHOTO_FILTER_LABEL[f] }))} />
      </div>
    </div>
  );
}
