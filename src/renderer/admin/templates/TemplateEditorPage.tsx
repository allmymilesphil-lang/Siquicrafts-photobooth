import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { PrintFormat } from '@shared/schemas/printFormat';
import {
  DEFAULT_PERMISSIONS,
  photoSlotCount,
  type Layer,
  type TemplateCollection,
  type TemplateDetail,
  type TemplateLayout,
  type TemplateMeta,
  type TemplatePermissions
} from '@shared/schemas/template';
import type { AssetKind } from '@shared/schemas/assets';
import { formatManilaDateTime } from '@shared/util/time';
import { Alert, Button, ColorField, EmptyState, SelectField, Spinner, Tabs, TextAreaField, TextField, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { renderToPng } from '../../rendering/renderTemplate';
import { useCan } from '../auth';
import { PageHeader } from '../AdminLayout';
import { EditorStage } from './EditorStage';
import { LayersPanel, PermissionsPanel, PropertiesPanel } from './panels';
import { PreviewModal } from './PreviewModal';
import { newLayerId, photo, refitLayout, text } from './starters';
import { TemplateStatusBadge } from './TemplateLibraryPage';

interface Doc {
  meta: TemplateMeta;
  formatId: string;
  layout: TemplateLayout;
  permissions: TemplatePermissions;
}

const docOf = (t: TemplateDetail): Doc => ({
  meta: { name: t.name, description: t.description, collectionId: t.collectionId, visibility: t.visibility },
  formatId: t.formatId,
  layout: t.layout,
  permissions: t.permissions ?? DEFAULT_PERMISSIONS
});

export function TemplateEditorPage() {
  const { id } = useParams();
  if (!id) return <EditorChooser />;
  return <Editor key={id} id={id} />;
}

function EditorChooser() {
  const list = useApi('templates:list', { collectionId: 'all', status: 'current', search: '' });
  return (
    <>
      <PageHeader title="Template Editor" subtitle="Choose a template to edit. New templates are created in the Template Library." />
      {!list.data ? (
        <Spinner />
      ) : list.data.length === 0 ? (
        <div className="card">
          <EmptyState icon="editor" title="No templates yet" action={<Link className="btn btn--primary" to="/templates">Go to Template Library</Link>}>
            Create a template from a starter layout in the Template Library, then edit it here.
          </EmptyState>
        </div>
      ) : (
        <div className="tpl-grid">
          {list.data.map((t) => (
            <Link key={t.id} to={`/template-editor/${t.id}`} className="tpl-card tpl-card--link">
              <div className="tpl-card__thumb">{t.previewUrl ? <img src={t.previewUrl} alt="" /> : <Icon name="image" size={28} />}</div>
              <div className="tpl-card__body">
                <strong>{t.name}</strong>
                <span className="field__hint">
                  {t.formatName} · v{t.currentVersion}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

function Editor({ id }: { id: string }) {
  const toast = useToast();
  const canEdit = useCan('templates.manage');
  const formats = useApi('formats:list');
  const collections = useApi('collections:list', { includeArchived: false });
  const [detail, setDetail] = useState<TemplateDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'layer' | 'template' | 'customer'>('template');
  const [zoom, setZoom] = useState<number | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [snapping, setSnapping] = useState(true);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const stageWrap = useRef<HTMLDivElement>(null);

  // History of the whole document
  const [doc, setDocState] = useState<Doc | null>(null);
  const [savedJson, setSavedJson] = useState('');
  const hist = useRef<{ past: Doc[]; future: Doc[]; anchor: Doc | null }>({ past: [], future: [], anchor: null });
  const [, force] = useState(0);

  const commit = useCallback((fn: (d: Doc) => Doc) => {
    setDocState((d) => {
      if (!d) return d;
      const next = fn(d);
      const base = hist.current.anchor ?? d;
      hist.current.anchor = null;
      if (JSON.stringify(next) !== JSON.stringify(base)) {
        hist.current.past = [...hist.current.past, base].slice(-100);
        hist.current.future = [];
      }
      return next;
    });
    force((n) => n + 1);
  }, []);
  const preview = useCallback((fn: (d: Doc) => Doc) => {
    setDocState((d) => {
      if (!d) return d;
      if (!hist.current.anchor) hist.current.anchor = d;
      return fn(d);
    });
  }, []);
  const undo = useCallback(() => {
    setDocState((d) => {
      const prev = hist.current.past.pop();
      if (!prev || !d) return d;
      hist.current.future.unshift(d);
      return prev;
    });
    force((n) => n + 1);
  }, []);
  const redo = useCallback(() => {
    setDocState((d) => {
      const next = hist.current.future.shift();
      if (!next || !d) return d;
      hist.current.past.push(d);
      return next;
    });
    force((n) => n + 1);
  }, []);

  const load = useCallback(async () => {
    try {
      const t = await api('templates:get', { id });
      setDetail(t);
      setAssetUrls(t.assetUrls);
      const d = docOf(t);
      setDocState(d);
      setSavedJson(JSON.stringify(d));
      hist.current = { past: [], future: [], anchor: null };
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : String(e));
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  // Fit zoom once the canvas size is known
  const fitZoom = useCallback(() => {
    if (!doc || !stageWrap.current) return 0.3;
    const r = stageWrap.current.getBoundingClientRect();
    const b = doc.layout.bleedPx;
    return Math.max(0.05, Math.min((r.width - 64) / (doc.layout.widthPx + 2 * b), (r.height - 64) / (doc.layout.heightPx + 2 * b)));
  }, [doc]);
  useEffect(() => {
    if (doc && zoom === null) setZoom(fitZoom());
  }, [doc, zoom, fitZoom]);

  const layers = doc?.layout.layers ?? [];
  const selected = layers.find((l) => l.id === selectedId) ?? null;
  const dirty = !!doc && JSON.stringify(doc) !== savedJson;
  const archived = detail?.status === 'archived';
  const readOnly = !canEdit || archived;

  const setLayers = (fn: (ls: Layer[]) => Layer[]) => commit((d) => ({ ...d, layout: { ...d.layout, layers: fn(d.layout.layers) } }));
  const patchLayer = (lid: string, patch: Partial<Layer>) => setLayers((ls) => ls.map((l) => (l.id === lid ? ({ ...l, ...patch } as Layer) : l)));
  const addLayer = (l: Layer) => {
    setLayers((ls) => [...ls, l]);
    setSelectedId(l.id);
    setTab('layer');
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (selected && !readOnly) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          setLayers((ls) => ls.filter((l) => l.id !== selected.id));
          setSelectedId(null);
        } else if (mod && e.key.toLowerCase() === 'd') {
          e.preventDefault();
          duplicateLayer(selected.id);
        } else if (e.key.startsWith('Arrow') && !selected.locked) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          patchLayer(selected.id, { x: selected.x + dx, y: selected.y + dy });
        } else if (e.key === 'Escape') setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const duplicateLayer = (lid: string) => {
    const src = layers.find((l) => l.id === lid);
    if (!src) return;
    const copy = { ...src, id: newLayerId(src.type), name: `${src.name} copy`, x: src.x + 30, y: src.y + 30 } as Layer;
    setLayers((ls) => {
      const i = ls.findIndex((l) => l.id === lid);
      return [...ls.slice(0, i + 1), copy, ...ls.slice(i + 1)];
    });
    setSelectedId(copy.id);
  };

  const moveLayer = (lid: string, dir: 1 | -1) =>
    setLayers((ls) => {
      const i = ls.findIndex((l) => l.id === lid);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= ls.length) return ls;
      const next = [...ls];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  const importArtwork = async (role: 'background' | 'overlay' | 'logo' | 'decoration') => {
    if (!doc) return;
    try {
      const asset = await api('assets:importImage', { kind: `template_${role}` as AssetKind });
      if (!asset) return;
      setAssetUrls((u) => ({ ...u, [asset.id]: asset.url }));
      const { widthPx: W, heightPx: H, bleedPx: b } = doc.layout;
      const aspect = asset.width && asset.height ? asset.width / asset.height : 1;
      let box = { x: -b, y: -b, w: W + 2 * b, h: H + 2 * b };
      if (role === 'logo' || role === 'decoration') {
        const w = Math.round(W * 0.35);
        const h = Math.round(w / aspect);
        box = { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h };
      }
      const layer: Layer = {
        id: newLayerId('image'),
        name: `${role[0]!.toUpperCase()}${role.slice(1)}: ${asset.originalName}`.slice(0, 60),
        type: 'image',
        role,
        assetId: asset.id,
        fit: role === 'logo' || role === 'decoration' ? 'contain' : role === 'background' ? 'cover' : 'stretch',
        ...box,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: role === 'background' || role === 'overlay'
      };
      if (role === 'background') {
        setLayers((ls) => [layer, ...ls]);
        setSelectedId(layer.id);
        setTab('layer');
      } else addLayer(layer);
      if (asset.width && asset.height && (role === 'background' || role === 'overlay')) {
        const needW = W + 2 * b;
        const needH = H + 2 * b;
        if (asset.width < needW * 0.9 || asset.height < needH * 0.9) {
          toast(`Artwork is ${asset.width}×${asset.height}px; the print needs ${needW}×${needH}px. It may look soft.`, 'error');
        } else toast(`Imported ${asset.originalName}`);
      } else toast(`Imported ${asset.originalName}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const nextCapture = () => {
    const used = layers.filter((l) => l.type === 'photo').map((l) => (l as { captureIndex: number }).captureIndex);
    return Math.min(8, used.length ? Math.max(...used) + 1 : 1);
  };

  const save = async () => {
    if (!doc || !detail) return;
    setSaving(true);
    setErrors({});
    try {
      const previewPng = await renderToPng(doc.layout, assetUrls, { scale: 1, maxSide: 640, includeBleed: false, labelPlaceholders: true });
      const saved = await api('templates:save', { id, input: { ...doc, note, previewPng } });
      setDetail(saved);
      setAssetUrls((u) => ({ ...u, ...saved.assetUrls }));
      const d = docOf(saved);
      setDocState(d);
      setSavedJson(JSON.stringify(d));
      setNote('');
      toast(`Saved as version ${saved.currentVersion}`);
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        toast(e.message, 'error');
      } else toast(String(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (status: 'enabled' | 'disabled' | 'draft' | 'archived') => {
    try {
      await api('templates:setStatus', { id, status });
      setDetail(await api('templates:get', { id }));
      toast(status === 'enabled' ? 'Template enabled for customers' : status === 'disabled' ? 'Template disabled' : status === 'archived' ? 'Template archived' : 'Template restored as draft');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const format: PrintFormat | undefined = useMemo(() => formats.data?.find((f) => f.id === doc?.formatId), [formats.data, doc?.formatId]);

  if (loadError) return <Alert tone="error">{loadError}</Alert>;
  if (!doc || !detail || !formats.data || !collections.data) return <Spinner />;
  const z = zoom ?? 0.3;

  return (
    <div className="editor-page">
      <div className="editor-head">
        <Link to="/templates" className="crumbs-link">
          <Icon name="back" size={16} /> Template Library
        </Link>
        <div className="editor-head__title">
          <h1>{doc.meta.name}</h1>
          <TemplateStatusBadge status={detail.status} />
          <span className="field__hint">
            v{detail.currentVersion} · {format?.name} · {doc.layout.orientation} · {photoSlotCount(doc.layout)} photo(s)
          </span>
        </div>
        <div className="row">
          <span className="field__hint">{dirty ? 'Unsaved changes' : `Saved ${formatManilaDateTime(detail.updatedAt)}`}</span>
          <Button size="sm" variant="ghost" onClick={undo} disabled={!hist.current.past.length || readOnly} aria-label="Undo" title="Undo (Ctrl+Z)">
            ↶ Undo
          </Button>
          <Button size="sm" variant="ghost" onClick={redo} disabled={!hist.current.future.length || readOnly} aria-label="Redo" title="Redo (Ctrl+Y)">
            ↷ Redo
          </Button>
          <Button size="sm" icon="image" onClick={() => setPreviewOpen(true)}>
            Preview
          </Button>
          {canEdit && detail.status !== 'archived' && (
            detail.status === 'enabled' ? (
              <Button size="sm" onClick={() => void setStatus('disabled')}>
                Disable
              </Button>
            ) : (
              <Button size="sm" icon="check" disabled={dirty} title={dirty ? 'Save first' : undefined} onClick={() => void setStatus('enabled')}>
                Enable
              </Button>
            )
          )}
          {canEdit && archived && (
            <Button size="sm" icon="restore" onClick={() => void setStatus('draft')}>
              Restore
            </Button>
          )}
          {!readOnly && (
            <Button size="sm" variant="primary" loading={saving} disabled={!dirty} onClick={() => void save()}>
              Save version
            </Button>
          )}
        </div>
      </div>
      {archived && <Alert tone="warn">This template is archived. Restore it to edit.</Alert>}

      <div className={`editor-body${readOnly ? ' is-readonly' : ''}`}>
        <aside className="editor-side">
          <h2 className="side-title">Add</h2>
          <div className="add-grid">
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => {
              const { widthPx: W, heightPx: H } = doc.layout;
              const w = Math.round(W * 0.6);
              const h = Math.round(w * 0.75);
              addLayer(photo(nextCapture(), Math.round((W - w) / 2), Math.round((H - h) / 2), w, h));
            }}>
              <Icon name="camera" /> Photo placeholder
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => {
              const { widthPx: W, heightPx: H } = doc.layout;
              addLayer(text('Text', 'static', 'Siquijor', Math.round(W * 0.1), Math.round(H * 0.45), Math.round(W * 0.8), Math.round(W * 0.15), Math.round(W * 0.08)));
            }}>
              <Icon name="edit" /> Text
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => {
              const { widthPx: W, heightPx: H } = doc.layout;
              addLayer(text('Customer name', 'customerName', 'Your name', Math.round(W * 0.1), Math.round(H * 0.5), Math.round(W * 0.8), Math.round(W * 0.12), Math.round(W * 0.06)));
              commit((d) => ({ ...d, permissions: { ...d.permissions, customerName: 'editable' } }));
            }}>
              <Icon name="user" /> Customer name
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => {
              const { widthPx: W, heightPx: H } = doc.layout;
              addLayer(text('Personal message', 'personalMessage', 'Your message', Math.round(W * 0.1), Math.round(H * 0.55), Math.round(W * 0.8), Math.round(W * 0.12), Math.round(W * 0.05), { fontFamily: 'Dancing Script Variable', fontWeight: 600 }));
              commit((d) => ({ ...d, permissions: { ...d.permissions, personalMessage: 'editable' } }));
            }}>
              <Icon name="edit" /> Message
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => {
              const { widthPx: W, heightPx: H } = doc.layout;
              addLayer(text('Date', 'date', '', Math.round(W * 0.1), Math.round(H * 0.9), Math.round(W * 0.8), Math.round(W * 0.08), Math.round(W * 0.04), { letterSpacing: 2 }));
            }}>
              <Icon name="events" /> Date
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => {
              const { widthPx: W, heightPx: H } = doc.layout;
              addLayer({ id: newLayerId('shape'), name: 'Shape', type: 'shape', shape: 'rect', fill: '#03AE9E', cornerRadius: 0, usesCustomerColor: false, x: 0, y: Math.round(H * 0.85), w: W, h: Math.round(H * 0.15), rotation: 0, opacity: 1, visible: true, locked: false });
            }}>
              <Icon name="products" /> Color block
            </button>
          </div>
          <h2 className="side-title">Artwork (PNG or JPEG)</h2>
          <div className="add-grid">
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => void importArtwork('background')}>
              <Icon name="image" /> Background
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => void importArtwork('overlay')}>
              <Icon name="library" /> Frame overlay
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => void importArtwork('logo')}>
              <Icon name="sun" /> Logo
            </button>
            <button type="button" className="add-btn" disabled={readOnly} onClick={() => void importArtwork('decoration')}>
              <Icon name="party" /> Decoration
            </button>
          </div>
          <h2 className="side-title">Layers</h2>
          <LayersPanel
            layers={layers}
            selectedId={selectedId}
            onSelect={(lid) => {
              setSelectedId(lid);
              setTab('layer');
            }}
            onChange={patchLayer}
            onMove={moveLayer}
            onDelete={(lid) => {
              setLayers((ls) => ls.filter((l) => l.id !== lid));
              setSelectedId(null);
            }}
            onDuplicate={duplicateLayer}
          />
        </aside>

        <section className="editor-center">
          <div className="stage-toolbar">
            <Button size="sm" variant="ghost" onClick={() => setZoom(Math.max(0.05, z / 1.25))} aria-label="Zoom out">
              −
            </Button>
            <span className="zoom-label">{Math.round(z * 100)}%</span>
            <Button size="sm" variant="ghost" onClick={() => setZoom(Math.min(4, z * 1.25))} aria-label="Zoom in">
              +
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setZoom(fitZoom())}>
              Fit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>
              100%
            </Button>
            <span className="toolbar-sep" />
            <label className="mini-check"><input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} /> Safe area</label>
            <label className="mini-check"><input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} /> Grid (5 mm)</label>
            <label className="mini-check"><input type="checkbox" checked={snapping} onChange={(e) => setSnapping(e.target.checked)} /> Snap</label>
          </div>
          <div className="stage-wrap" ref={stageWrap}>
            <EditorStage
              layout={doc.layout}
              assetUrls={assetUrls}
              zoom={z}
              showGrid={showGrid}
              showGuides={showGuides}
              snapping={snapping}
              selectedId={selectedId}
              onSelect={(sid) => {
                setSelectedId(sid);
                if (sid) setTab('layer');
              }}
              onPreview={(ls) => !readOnly && preview((d) => ({ ...d, layout: { ...d.layout, layers: ls } }))}
              onCommit={(ls) => !readOnly && commit((d) => ({ ...d, layout: { ...d.layout, layers: ls } }))}
            />
          </div>
          <p className="field__hint stage-hint">
            Drag to move, corners to resize (Shift keeps proportions), top handle to rotate. Arrow keys nudge, Delete removes, Ctrl+Z undoes. Hold Alt to drag without snapping.
          </p>
        </section>

        <aside className="editor-side editor-side--right">
          <Tabs
            tabs={[
              { value: 'layer', label: 'Layer' },
              { value: 'template', label: 'Template' },
              { value: 'customer', label: 'Customer' }
            ]}
            value={tab}
            onChange={setTab}
          />
          <fieldset className="editor-fields" disabled={readOnly}>
            {tab === 'layer' &&
              (selected ? (
                <PropertiesPanel layer={selected} layout={doc.layout} onChange={(patch) => patchLayer(selected.id, patch)} />
              ) : (
                <p className="field__hint pad-sm">Select a layer on the canvas or in the layers list.</p>
              ))}
            {tab === 'template' && (
              <div className="props">
                <TextField label="Template name" value={doc.meta.name} onChange={(e) => commit((d) => ({ ...d, meta: { ...d.meta, name: e.target.value } }))} error={errors['meta.name']} />
                <TextAreaField label="Description" value={doc.meta.description} onChange={(e) => commit((d) => ({ ...d, meta: { ...d.meta, description: e.target.value } }))} />
                <SelectField
                  label="Collection"
                  value={doc.meta.collectionId ?? ''}
                  onChange={(e) => commit((d) => ({ ...d, meta: { ...d.meta, collectionId: e.target.value || null } }))}
                  options={[{ value: '', label: 'No collection' }, ...(collections.data as TemplateCollection[]).map((c) => ({ value: c.id, label: c.name }))]}
                />
                <SelectField
                  label="Visibility"
                  value={doc.meta.visibility}
                  onChange={(e) => commit((d) => ({ ...d, meta: { ...d.meta, visibility: e.target.value as 'public' } }))}
                  options={[
                    { value: 'public', label: 'Public: Tourist Mode and any event' },
                    { value: 'private', label: 'Private: only events it is assigned to' }
                  ]}
                />
                <SelectField
                  label="Print size"
                  value={doc.formatId}
                  hint={format && !format.enabled ? 'This size is not approved yet. Approve it in Print sizes before enabling.' : 'Changing size scales every layer to fit.'}
                  onChange={(e) => {
                    const f = formats.data!.find((x) => x.id === e.target.value)!;
                    commit((d) => ({ ...d, formatId: f.id, layout: refitLayout(d.layout, f, d.layout.orientation) }));
                    setZoom(null);
                  }}
                  options={formats.data.map((f) => ({ value: f.id, label: `${f.name}${f.enabled ? '' : ' (not approved)'}` }))}
                />
                <SelectField
                  label="Orientation"
                  value={doc.layout.orientation}
                  onChange={(e) => {
                    if (!format) return;
                    commit((d) => ({ ...d, layout: refitLayout(d.layout, format, e.target.value as 'portrait') }));
                    setZoom(null);
                  }}
                  options={[
                    { value: 'portrait', label: 'Portrait' },
                    { value: 'landscape', label: 'Landscape' }
                  ]}
                />
                <ColorField label="Background color" value={doc.layout.background} onValue={(v) => commit((d) => ({ ...d, layout: { ...d.layout, background: v } }))} error={errors['layout.background']} />
                <TextField label="Version note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed?" maxLength={200} />
                <div className="field">
                  <span className="field__label">Version history</span>
                  <ul className="versions">
                    {detail.versions.map((v) => (
                      <li key={v.id}>
                        <span>
                          <strong>v{v.version}</strong> {formatManilaDateTime(v.createdAt)}
                          {v.note && <span className="field__hint"> · {v.note}</span>}
                        </span>
                        {v.version !== detail.currentVersion && canEdit && !archived && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              try {
                                await api('templates:restoreVersion', { id, versionId: v.id });
                                await load();
                                toast(`Version ${v.version} restored as a new version`);
                              } catch (e) {
                                toast(e instanceof ApiError ? e.message : String(e), 'error');
                              }
                            }}
                          >
                            Restore
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            {tab === 'customer' && (
              <PermissionsPanel value={doc.permissions} onChange={(p) => commit((d) => ({ ...d, permissions: p }))} layout={doc.layout} errors={Object.fromEntries(Object.entries(errors).map(([k, v]) => [k.replace('permissions.', ''), v]))} />
            )}
          </fieldset>
        </aside>
      </div>

      {previewOpen && <PreviewModal name={doc.meta.name} layout={doc.layout} permissions={doc.permissions} assetUrls={assetUrls} onClose={() => setPreviewOpen(false)} />}
    </div>
  );
}
