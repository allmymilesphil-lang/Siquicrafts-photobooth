import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EVENT_LAYOUT_GROUPS, EVENT_LAYOUTS, type EventLayoutGroup } from '@shared/eventLayouts';
import type { BoothEvent } from '@shared/schemas/event';
import { DEFAULT_DESIGN_OPTIONS, LOGO_PLACES, MAX_NUDGE_MM, type DesignColor, type DesignLook, type DesignOptions, type EventDesign, type Headline } from '@shared/schemas/eventDesign';
import type { EventTheme } from '@shared/schemas/eventTheme';
import type { PrintFormat } from '@shared/schemas/printFormat';
import { TEMPLATE_FONTS, type TemplateFont } from '@shared/schemas/templateConstants';
import { Alert, Button, Card, ColorField, NumberField, Segmented, SelectField, Spinner, Toggle, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { smallestTextPt } from '../../rendering/renderTemplate';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import { composeDesign, formatForLayout, headlineText, type DesignLogo } from './composeDesign';
import { eventLogo, renderDesign } from './designs';
import '../templates/templates.css';
import '../themes/themes.css';

const GROUPS = Object.keys(EVENT_LAYOUT_GROUPS) as EventLayoutGroup[];
const HEADLINE_LABEL: Record<Headline, string> = { eventName: 'Event name', couple: 'Bride and groom', celebrant: 'Celebrant', none: 'No headline' };
/** Below this, words are hard to read on paper. */
const MIN_READABLE_PT = 5;
const lookOf = (t: EventTheme): DesignLook => ({ name: t.name, style: t.style, art: t.art, assetSizes: t.assetSizes });
const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

/** Choose format, layout and theme, then place the event's details, with a live preview of the print. */
export function EventDesignPage() {
  const { id: eventId, designId } = useParams();
  const canManage = useCan('events.manage');
  const formats = useApi('formats:list');
  const themes = useApi('eventThemes:list');
  const categories = useApi('eventCategories:list');
  const [loaded, setLoaded] = useState<{ event: BoothEvent; logo: (DesignLogo & { url: string }) | null; designs: EventDesign[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const event = await api('events:get', { id: eventId! });
      const [logo, designs] = await Promise.all([eventLogo(event), api('eventDesigns:list', { eventId: eventId! })]);
      if (designId && !designs.some((d) => d.id === designId)) throw new Error('Design not found');
      if (alive) setLoaded({ event, logo, designs });
    })().catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [eventId, designId]);

  if (error) return <Alert tone="error">{error}</Alert>;
  if (!loaded || !formats.data || !themes.data || !categories.data) return <Spinner />;
  if (!canManage || loaded.event.status === 'archived') return <Alert tone="warn">You can't change the designs of this event.</Alert>;
  return (
    <DesignForm
      {...loaded}
      design={loaded.designs.find((d) => d.id === designId) ?? null}
      formats={formats.data}
      themes={themes.data}
      categoryName={(cid) => categories.data!.find((c) => c.id === cid)?.name ?? ''}
    />
  );
}

function DesignForm({ event, logo, designs, design, formats, themes, categoryName }: { event: BoothEvent; logo: (DesignLogo & { url: string }) | null; designs: EventDesign[]; design: EventDesign | null; formats: PrintFormat[]; themes: EventTheme[]; categoryName: (id: string) => string }) {
  const nav = useNavigate();
  const toast = useToast();
  // A new design starts like the event's last one, so its style is set only once.
  const like = design ?? designs.at(-1) ?? null;
  const [layoutId, setLayoutId] = useState(design?.layoutId ?? EVENT_LAYOUTS[0]!.id);
  const [themeId, setThemeId] = useState<string>(() => {
    const t = themes.find((x) => x.id === like?.themeId);
    if (t?.enabled) return t.id;
    return design?.look ? 'saved' : '';
  });
  const [options, setOptions] = useState<DesignOptions>(() => like?.options ?? firstOptions(event, !!logo));
  const [preview, setPreview] = useState<string | null>(null);
  const [tooSmall, setTooSmall] = useState(false);
  const [saving, setSaving] = useState(false);

  const group = EVENT_LAYOUTS.find((l) => l.id === layoutId)!.group;
  const format = formatForLayout(formats, layoutId);
  const offered = themes.filter((t) => t.enabled && t.groups.includes(group));
  const theme = themes.find((t) => t.id === themeId);
  const look = useMemo(() => (themeId === 'saved' ? (design?.look ?? null) : theme ? lookOf(theme) : null), [themeId, theme, design]);
  const urls = useMemo(() => ({ ...design?.assetUrls, ...theme?.assetUrls, ...(logo ? { [logo.assetId]: logo.url } : {}) }), [design, theme, logo]);
  const layout = useMemo(() => {
    if (!format || [options.textColor, options.paperColor].some((c) => c.startsWith('#') && !isHex(c))) return null;
    return composeDesign(format, layoutId, look, options, event, logo);
  }, [format, layoutId, look, options, event, logo]);

  useEffect(() => {
    if (!layout) return;
    let alive = true;
    void Promise.all([renderDesign(layout, urls, 'live'), smallestTextPt(layout)])
      .then(([src, pt]) => {
        if (!alive) return;
        setPreview(src);
        setTooSmall(pt !== null && pt < MIN_READABLE_PT);
      })
      .catch(() => alive && setPreview(null));
    return () => {
      alive = false;
    };
  }, [layout, urls]);

  const set = (patch: Partial<DesignOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const setLogo = (patch: Partial<DesignOptions['logo']>) => setOptions((o) => ({ ...o, logo: { ...o.logo, ...patch } }));
  const chooseGroup = (g: EventLayoutGroup) => {
    setLayoutId(EVENT_LAYOUTS.find((l) => l.group === g)!.id);
    if (theme && !theme.groups.includes(g)) setThemeId('');
  };

  const save = async () => {
    if (!layout) return;
    setSaving(true);
    try {
      const previewPng = await renderDesign(layout, urls, 'saved');
      await api('eventDesigns:save', { eventId: event.id, id: design?.id ?? null, input: { layoutId, themeId: theme?.id ?? null, look, options, layout, previewPng } });
      toast(design ? 'Design saved' : 'Design added to the event');
      nav(`/events/${event.id}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
      setSaving(false);
    }
  };

  const missing = [
    options.headline !== 'none' && !headlineText(event, options.headline) && HEADLINE_LABEL[options.headline].toLowerCase(),
    options.showAge && !event.details.age && 'age',
    options.showMessage && !event.details.message && 'message',
    options.showVenue && !event.location && 'location'
  ].filter(Boolean);
  const has = (role: 'background' | 'overlay' | 'decoration') => !!look?.art.some((a) => a.group === group && a.role === role && (a.layoutId === null || a.layoutId === layoutId));

  return (
    <>
      <div className="crumbs">
        <Link to={`/events/${event.id}`}>
          <Icon name="back" size={16} /> {event.name}
        </Link>
      </div>
      <PageHeader title={design ? 'Edit design' : 'New design'} subtitle={`${categoryName(event.eventType)} · for this event only`} />
      {design?.editedByHand && <Alert tone="warn">This design was changed in the Template Editor. Saving here replaces those changes. The old version stays in its history.</Alert>}
      <div className="theme-editor">
        <div className="editor">
          <Card title="1. Print format and layout" subtitle="The layout sets how many photos guests take">
            <div className="stack">
              <Segmented label="Print format" value={group} onChange={chooseGroup} options={GROUPS.map((g) => ({ value: g, label: EVENT_LAYOUT_GROUPS[g].label }))} />
              {!format ? (
                <Alert tone="warn">This print size is missing or not approved. Check Template Library → Print sizes.</Alert>
              ) : (
                <div className="starter-grid" role="radiogroup" aria-label="Photo layout">
                  {EVENT_LAYOUTS.filter((l) => l.group === group).map((l) => (
                    <button key={l.id} type="button" role="radio" aria-checked={l.id === layoutId} className={`starter${l.id === layoutId ? ' is-on' : ''}`} onClick={() => setLayoutId(l.id)}>
                      <span className="starter__thumb">
                        <LayoutThumb layoutId={l.id} canvas={EVENT_LAYOUT_GROUPS[l.group].canvas} />
                      </span>
                      <strong>{l.name}</strong>
                      <span className="field__hint">
                        {l.photos.length} photo{l.photos.length === 1 ? '' : 's'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card title="2. Theme" subtitle="Your uploaded artwork, colors and font">
            <div className="stack">
              <SelectField
                label="Theme"
                value={themeId}
                onChange={(e) => setThemeId(e.target.value)}
                options={[
                  { value: '', label: 'No theme' },
                  ...(design?.look ? [{ value: 'saved', label: `${design.look.name} (as saved in this design)` }] : []),
                  ...[...offered]
                    .sort((a, b) => Number(b.categoryId === event.eventType) - Number(a.categoryId === event.eventType))
                    .map((t) => ({ value: t.id, label: `${t.name} · ${categoryName(t.categoryId)}` }))
                ]}
                hint={offered.length ? `Themes for ${EVENT_LAYOUT_GROUPS[group].label}. ${categoryName(event.eventType)} themes come first.` : undefined}
              />
              {!offered.length && (
                <p className="page-sub">
                  No themes for {EVENT_LAYOUT_GROUPS[group].label} yet. <Link to="/themes">Upload artwork in Event Themes.</Link>
                </p>
              )}
              {has('background') && <Toggle label="Use the background" checked={options.useBackground} onChange={(v) => set({ useBackground: v })} />}
              {has('overlay') && <Toggle label="Use the overlay" checked={options.useOverlay} onChange={(v) => set({ useOverlay: v })} />}
              {has('decoration') && <Toggle label="Use the decoration" checked={options.useDecoration} onChange={(v) => set({ useDecoration: v })} />}
              <ColorChoice label="Paper color" value={options.paperColor} themed={look?.style.backgroundColor ?? '#FFFFFF'} themeLabel={look ? "Theme's color" : 'White'} onChange={(v) => set({ paperColor: v })} />
            </div>
          </Card>

          <Card title="3. Event details" subtitle="The words come from the event page, so a change there updates every design">
            <div className="stack">
              <SelectField label="Headline" value={options.headline} onChange={(e) => set({ headline: e.target.value as Headline })} options={(Object.keys(HEADLINE_LABEL) as Headline[]).map((h) => ({ value: h, label: headlineText(event, h) ? `${HEADLINE_LABEL[h]}: ${headlineText(event, h)}` : HEADLINE_LABEL[h] }))} />
              <Toggle label="Date" checked={options.showDate} onChange={(v) => set({ showDate: v })} />
              <Toggle label="Birthday age" checked={options.showAge} onChange={(v) => set({ showAge: v })} />
              <Toggle label="Venue" checked={options.showVenue} onChange={(v) => set({ showVenue: v })} />
              <Toggle label="Message or dedication" checked={options.showMessage} onChange={(v) => set({ showMessage: v })} />
              {missing.length > 0 && <Alert tone="warn">Not filled in on the event page yet, so it won't print: {missing.join(', ')}.</Alert>}
            </div>
          </Card>

          <Card title="4. Text style and position">
            <div className="stack">
              <div className="form-grid">
                <SelectField label="Font" value={options.fontFamily ?? ''} onChange={(e) => set({ fontFamily: (e.target.value || null) as TemplateFont | null })} options={[{ value: '', label: "Theme's font" }, ...TEMPLATE_FONTS.map((f) => ({ value: f, label: f.replace(' Variable', '') }))]} />
                <NumberField label="Text size (%)" value={options.textSizePct} onValue={(n) => set({ textSizePct: n })} min={40} max={200} hint="40–200. Long words shrink by themselves to fit." />
              </div>
              <ColorChoice label="Text color" value={options.textColor} themed={look?.style.textColor ?? event.branding.primaryColor} themeLabel={look ? "Theme's color" : "Event's main color"} onChange={(v) => set({ textColor: v })} />
              <div className="field">
                <span className="field__label">Text alignment</span>
                <Segmented label="Text alignment" value={options.align} onChange={(v) => set({ align: v })} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
              </div>
              <Nudge label="Move text left or right" value={options.moveRightMm} words={['left', 'right']} onChange={(n) => set({ moveRightMm: n })} />
              <Nudge label="Move text up or down" value={options.moveDownMm} words={['up', 'down']} onChange={(n) => set({ moveDownMm: n })} />
            </div>
          </Card>

          <Card title="5. Logo or monogram">
            {!logo ? (
              <p className="page-sub">This event has no logo. Import one on the event page under "Event or client logo".</p>
            ) : (
              <div className="stack">
                <Toggle label="Print the logo" checked={options.logo.show} onChange={(v) => setLogo({ show: v })} />
                {options.logo.show && (
                  <div className="form-grid">
                    <SelectField label="Logo position" value={options.logo.place} onChange={(e) => setLogo({ place: e.target.value as DesignOptions['logo']['place'] })} options={LOGO_PLACES.map((p) => ({ value: p, label: p === 'beside' ? 'Next to the text' : (p[0]!.toUpperCase() + p.slice(1)).replace('-', ' ') }))} />
                    {options.logo.place === 'beside' ? <p className="field__hint">It fills the space next to the text. Choose another position to set its size.</p> : <NumberField label="Logo width (% of print)" value={options.logo.sizePct} onValue={(n) => setLogo({ sizePct: n })} min={5} max={100} />}
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>

        <Card title="Preview" subtitle="Sample photos with this event's details" className="theme-preview">
          <div className="stack">
            <div className="theme-preview__stage">{!format ? null : preview ? <img src={preview} alt="Preview of the design" /> : <Spinner />}</div>
            {tooSmall && <Alert tone="warn">Some words are very small and may be hard to read in print. Use a shorter text or show fewer details.</Alert>}
          </div>
        </Card>
      </div>
      <div className="savebar">
        <span className="field__hint">{design ? '' : 'Not added yet'}</span>
        <div className="row">
          <Button onClick={() => nav(`/events/${event.id}`)}>Cancel</Button>
          <Button variant="primary" loading={saving} disabled={!layout} onClick={() => void save()}>
            {design ? 'Save design' : 'Add to event'}
          </Button>
        </div>
      </div>
    </>
  );
}

/** Starting choices from what the event has filled in. */
function firstOptions(e: BoothEvent, hasLogo: boolean): DesignOptions {
  const d = e.details;
  return {
    ...DEFAULT_DESIGN_OPTIONS,
    headline: d.brideName && d.groomName ? 'couple' : d.celebrant ? 'celebrant' : 'eventName',
    showAge: !!d.age,
    showMessage: !!d.message,
    logo: { ...DEFAULT_DESIGN_OPTIONS.logo, show: hasLogo }
  };
}

function LayoutThumb({ layoutId, canvas: [W, H] }: { layoutId: string; canvas: [number, number] }) {
  const l = EVENT_LAYOUTS.find((x) => x.id === layoutId)!;
  return (
    <svg className="layout-thumb" width={W > H ? 110 : (100 * W) / H} height={W > H ? (110 * H) / W : 100} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect width={W} height={H} className="layout-thumb__paper" />
      {l.photos.map(([x, y, w, h], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} className="layout-thumb__photo" />
      ))}
    </svg>
  );
}

function ColorChoice({ label, value, themed, themeLabel, onChange }: { label: string; value: DesignColor; themed: string; themeLabel: string; onChange: (v: DesignColor) => void }) {
  const custom = value.startsWith('#');
  return (
    <div className="form-grid">
      <SelectField
        label={label}
        value={custom ? 'custom' : value}
        onChange={(e) => onChange((e.target.value === 'custom' ? themed : e.target.value) as DesignColor)}
        options={[
          { value: 'theme', label: themeLabel },
          { value: 'main', label: "Event's main color" },
          { value: 'accent', label: "Event's accent color" },
          { value: 'custom', label: 'Another color' }
        ]}
      />
      {custom && <ColorField label={`${label} (custom)`} value={value} onValue={(v) => onChange(v.startsWith('#') ? (v as DesignColor) : (`#${v}` as DesignColor))} />}
    </div>
  );
}

function Nudge({ label, value, words, onChange }: { label: string; value: number; words: [string, string]; onChange: (n: number) => void }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input type="range" min={-MAX_NUDGE_MM} max={MAX_NUDGE_MM} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="field__hint">{value === 0 ? "In the layout's own place" : `${Math.abs(value)} mm ${value < 0 ? words[0] : words[1]}`}</span>
    </label>
  );
}
