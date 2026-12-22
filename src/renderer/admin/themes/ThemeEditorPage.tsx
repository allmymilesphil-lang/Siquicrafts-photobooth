import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EVENT_LAYOUT_GROUPS, EVENT_LAYOUTS, type EventLayoutGroup } from '@shared/eventLayouts';
import { photoSlotCount } from '@shared/schemas/template';
import { artKey, DEFAULT_PLACEMENT, DEFAULT_THEME_STYLE, THEME_ANCHORS, themeGroups, type ThemeArt, type ThemeArtRole, type ThemeInput, type ThemePlacement } from '@shared/schemas/eventTheme';
import { TEMPLATE_FONTS, type TemplateFont } from '@shared/schemas/templateConstants';
import { Alert, Button, Card, ColorField, Modal, NumberField, Segmented, SelectField, Spinner, TextField, Toggle, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { renderToPng, samplePhotos } from '../../rendering/renderTemplate';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import { buildLayout, startersFor } from '../templates/starters';
import { applyTheme } from './applyTheme';
import './themes.css';

const GROUPS = Object.keys(EVENT_LAYOUT_GROUPS) as EventLayoutGroup[];
const ROLES: Array<{ role: ThemeArtRole; label: string; hint: (px: string) => string }> = [
  { role: 'background', label: 'Background', hint: (px) => `PNG or JPEG, ideally ${px} px. Sits under the photos.` },
  { role: 'overlay', label: 'Overlay', hint: (px) => `Transparent PNG, ${px} px. Sits over the photos, like a frame.` },
  { role: 'decoration', label: 'Decoration', hint: () => 'Transparent PNG of any size, for example flowers or a ribbon.' }
];
const ANCHOR_LABEL = (a: string) => (a[0]!.toUpperCase() + a.slice(1)).replace('-', ' ');
const fontLabel = (f: string) => f.replace(' Variable', '');

/** Create or edit one event theme. Uploads show in the preview at once; the theme changes only when it is saved. */
export function ThemeEditorPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const canEdit = useCan('templates.manage');
  const categories = useApi('eventCategories:list');
  const formats = useApi('formats:list');
  const [form, setForm] = useState<ThemeInput | null>(id ? null : { name: '', categoryId: 'wedding', enabled: true, coverAssetId: null, style: DEFAULT_THEME_STYLE, art: [] });
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [warnings, setWarnings] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [group, setGroup] = useState<EventLayoutGroup>('landscape');
  const [layoutId, setLayoutId] = useState<string>(EVENT_LAYOUTS[0]!.id);
  /** Whether uploads go to every layout of the format, or only to the layout in the preview. */
  const [scope, setScope] = useState<'all' | 'one'>('all');
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    api('eventThemes:get', { id })
      .then((t) => {
        if (!alive) return;
        const { name, categoryId, enabled, coverAssetId, style, art } = t;
        setForm({ name, categoryId, enabled, coverAssetId, style, art });
        setUrls({ ...t.assetUrls, ...(t.coverAssetId && t.coverUrl ? { [t.coverAssetId]: t.coverUrl } : {}) });
        setSizes(t.assetSizes);
        setDirty(false);
      })
      .catch((e) => alive && setLoadError(e instanceof ApiError ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [id]);

  const layout = EVENT_LAYOUTS.find((l) => l.id === layoutId)!;
  const plain = useMemo(() => {
    for (const f of formats.data ?? []) {
      const s = startersFor(f).find((x) => x.id === layoutId);
      if (s) return buildLayout(f, s);
    }
    return null;
  }, [formats.data, layoutId]);

  const style = form?.style;
  const art = form?.art;
  useEffect(() => {
    if (!plain || !style || !art || !/^#[0-9a-f]{6}$/i.test(style.backgroundColor) || !/^#[0-9a-f]{6}$/i.test(style.textColor)) return;
    let alive = true;
    const themed = applyTheme(plain, layoutId, { style, art, assetSizes: sizes });
    void renderToPng(themed, urls, { scale: 1, maxSide: 1040, includeBleed: false, photos: samplePhotos(photoSlotCount(themed)), values: { eventName: 'Sample event name' } })
      .then((src) => alive && setPreview(src))
      .catch(() => alive && setPreview(null));
    return () => {
      alive = false;
    };
  }, [plain, layoutId, style, art, sizes, urls]);

  if (loadError) return <Alert tone="error">{loadError}</Alert>;
  if (!form || !categories.data || !formats.data) return <Spinner />;

  const update = (patch: Partial<ThemeInput>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setDirty(true);
  };
  const updateStyle = (patch: Partial<ThemeInput['style']>) => update({ style: { ...form.style, ...patch } });
  const target = scope === 'all' ? null : layoutId;
  const artFor = (role: ThemeArtRole) => form.art.find((a) => a.group === group && a.layoutId === target && a.role === role);
  const setArt = (key: string, next: ThemeArt | null) => {
    setForm((f) => (f ? { ...f, art: [...f.art.filter((a) => artKey(a) !== key), ...(next ? [next] : [])] } : f));
    setDirty(true);
  };
  const px = EVENT_LAYOUT_GROUPS[group].canvas.join(' × ');

  const upload = async (role: ThemeArtRole | 'cover') => {
    const slot = { group, layoutId: target };
    try {
      const r = await api('eventThemes:importArt', { role, group: role === 'cover' ? null : group });
      if (!r) return;
      setUrls((u) => ({ ...u, [r.asset.id]: r.asset.url }));
      setSizes((s) => ({ ...s, [r.asset.id]: { width: r.asset.width ?? 1, height: r.asset.height ?? 1 } }));
      if (role === 'cover') return update({ coverAssetId: r.asset.id });
      const key = artKey({ ...slot, role });
      const old = form.art.find((a) => artKey(a) === key);
      setArt(key, { ...slot, role, assetId: r.asset.id, placement: role === 'decoration' ? (old?.placement ?? DEFAULT_PLACEMENT) : null });
      setWarnings((w) => ({ ...w, [key]: r.warning ?? '' }));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const chooseGroup = (g: EventLayoutGroup) => {
    setGroup(g);
    setLayoutId(EVENT_LAYOUTS.find((l) => l.group === g)!.id);
  };

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const saved = await api('eventThemes:save', { id: id ?? null, input: form });
      setDirty(false);
      toast(id ? 'Theme saved' : 'Theme created');
      if (!id) nav(`/themes/${saved.id}`, { replace: true });
    } catch (e) {
      if (e instanceof ApiError) setErrors(e.fields);
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      await api('eventThemes:delete', { id: id! });
      toast('Theme deleted');
      nav('/themes');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const decoration = artFor('decoration');
  const place = (patch: Partial<ThemePlacement>) => decoration && setArt(artKey(decoration), { ...decoration, placement: { ...(decoration.placement ?? DEFAULT_PLACEMENT), ...patch } });

  return (
    <>
      <div className="crumbs">
        <Link to="/themes">
          <Icon name="back" size={16} /> Event Themes
        </Link>
      </div>
      <PageHeader
        title={form.name || (id ? 'Theme' : 'New theme')}
        subtitle={`Works with ${themeGroups(form.art).map((g) => EVENT_LAYOUT_GROUPS[g].label).join(', ')}`}
        actions={
          id &&
          canEdit && (
            <Button variant="ghost" icon="trash" onClick={() => setDeleting(true)}>
              Delete theme
            </Button>
          )
        }
      />
      <div className="theme-editor">
        <fieldset className="editor" disabled={!canEdit}>
          <Card title="Theme details">
            <div className="stack">
              <div className="form-grid">
                <TextField label="Theme name" value={form.name} onChange={(e) => update({ name: e.target.value })} error={errors.name} placeholder="e.g. Garden Wedding" />
                <SelectField label="Category" value={form.categoryId} onChange={(e) => update({ categoryId: e.target.value })} error={errors.categoryId} options={categories.data.map((c) => ({ value: c.id, label: c.name }))} />
              </div>
              <ArtSlot label="Cover image" hint="Shown in the theme list only. PNG or JPEG." url={form.coverAssetId ? urls[form.coverAssetId] : undefined} onUpload={() => void upload('cover')} onRemove={() => update({ coverAssetId: null })} />
              <Toggle label="Offer this theme" description="Turn off to hide it when choosing a theme. Designs already made keep it." checked={form.enabled} onChange={(v) => update({ enabled: v })} />
            </div>
          </Card>

          <Card title="Artwork" subtitle="Upload artwork for the formats you want to offer. With no artwork at all, the theme's colors work with every format.">
            <div className="stack">
              <Segmented label="Print format" value={group} onChange={chooseGroup} options={GROUPS.map((g) => ({ value: g, label: EVENT_LAYOUT_GROUPS[g].label }))} />
              <SelectField
                label="Use this artwork with"
                value={scope}
                onChange={(e) => setScope(e.target.value as 'all' | 'one')}
                options={[
                  { value: 'all', label: `Every ${EVENT_LAYOUT_GROUPS[group].label} layout` },
                  { value: 'one', label: `Only "${layout.name}"` }
                ]}
                hint={scope === 'one' ? 'Used instead of the general artwork for this layout. Choose another layout in the preview.' : undefined}
              />
              {ROLES.map(({ role, label, hint }) => {
                const a = artFor(role);
                const key = artKey({ group, layoutId: target, role });
                return (
                  <div key={role} className="stack">
                    <ArtSlot label={label} hint={hint(px)} url={a ? urls[a.assetId] : undefined} onUpload={() => void upload(role)} onRemove={() => setArt(key, null)} />
                    {a && warnings[key] && (
                      <div className="art-warning">
                        <Alert tone="warn">{warnings[key]}</Alert>
                      </div>
                    )}
                  </div>
                );
              })}
              {decoration && (
                <div className="form-grid">
                  <SelectField label="Decoration position" value={decoration.placement?.anchor ?? DEFAULT_PLACEMENT.anchor} onChange={(e) => place({ anchor: e.target.value as ThemePlacement['anchor'] })} options={THEME_ANCHORS.map((a) => ({ value: a, label: ANCHOR_LABEL(a) }))} />
                  <NumberField label="Decoration width (% of print)" value={decoration.placement?.sizePct ?? DEFAULT_PLACEMENT.sizePct} onValue={(n) => place({ sizePct: n })} min={5} max={100} />
                </div>
              )}
            </div>
          </Card>

          <Card title="Colors and font" subtitle="Used for the event name and date on every layout">
            <div className="form-grid">
              <ColorField label="Paper color" value={form.style.backgroundColor} onValue={(v) => updateStyle({ backgroundColor: v })} error={errors['style.backgroundColor']} />
              <ColorField label="Text color" value={form.style.textColor} onValue={(v) => updateStyle({ textColor: v })} error={errors['style.textColor']} />
              <SelectField label="Font" value={form.style.fontFamily} onChange={(e) => updateStyle({ fontFamily: e.target.value as TemplateFont })} options={TEMPLATE_FONTS.map((f) => ({ value: f, label: fontLabel(f) }))} />
            </div>
          </Card>
        </fieldset>

        <Card title="Preview" subtitle="Sample photos and text" className="theme-preview">
          <div className="stack">
            <SelectField label="Layout" value={layoutId} onChange={(e) => setLayoutId(e.target.value)} options={EVENT_LAYOUTS.filter((l) => l.group === group).map((l) => ({ value: l.id, label: l.name }))} />
            <div className="theme-preview__stage">{!plain ? <Alert tone="warn">Add this print size in Template Library → Print sizes to see the preview.</Alert> : preview ? <img src={preview} alt={`Preview of ${layout.name}`} /> : <Spinner />}</div>
          </div>
        </Card>
      </div>

      {canEdit && (
        <div className="savebar">
          <span className="field__hint">{dirty ? 'You have unsaved changes' : id ? 'All changes saved' : 'Not saved yet'}</span>
          <div className="row">
            <Button onClick={() => nav('/themes')}>Cancel</Button>
            <Button variant="primary" loading={saving} disabled={form.name.trim().length < 2 || (!dirty && !!id)} onClick={() => void save()}>
              {id ? 'Save theme' : 'Create theme'}
            </Button>
          </div>
        </div>
      )}
      {deleting && (
        <Modal
          title={`Delete "${form.name}"?`}
          onClose={() => setDeleting(false)}
          actions={
            <>
              <Button onClick={() => setDeleting(false)}>Cancel</Button>
              <Button variant="danger" onClick={() => void remove()}>
                Delete theme
              </Button>
            </>
          }
        >
          <p>The theme is removed from this booth. Designs already made with it keep their artwork. To hide it for a while, turn off "Offer this theme" instead.</p>
        </Modal>
      )}
    </>
  );
}

function ArtSlot({ label, hint, url, onUpload, onRemove }: { label: string; hint: string; url?: string; onUpload: () => void; onRemove: () => void }) {
  return (
    <div className="asset-picker">
      <div className="asset-picker__thumb">{url ? <img src={url} alt="" /> : <Icon name="image" size={22} />}</div>
      <div className="asset-picker__text">
        <span className="field__label">{label}</span>
        <span className="field__hint">{hint}</span>
      </div>
      <div className="row">
        <Button size="sm" icon="folder" onClick={onUpload} aria-label={`${url ? 'Replace' : 'Upload'} ${label.toLowerCase()}`}>
          {url ? 'Replace' : 'Upload'}
        </Button>
        {url && (
          <Button size="sm" variant="ghost" onClick={onRemove} aria-label={`Remove ${label.toLowerCase()}`}>
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}
