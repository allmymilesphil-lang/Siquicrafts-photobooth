import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PRINT_FORMAT_KINDS, type PrintFormat, type PrintFormatInput } from '@shared/schemas/printFormat';
import { hiddenReason, type HiddenReason } from '@shared/onBooth';
import { DEFAULT_PERMISSIONS, PARTIES, PARTY_LABEL, type TemplateCollection, type TemplateStatus, type TemplateSummary } from '@shared/schemas/template';
import {
  Alert,
  Badge,
  Button,
  Card,
  ColorField,
  EmptyState,
  Modal,
  NumberField,
  Segmented,
  SelectField,
  Spinner,
  Tabs,
  TextAreaField,
  TextField,
  Toggle,
  useToast
} from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { renderToPng } from '../../rendering/renderTemplate';
import { useCan } from '../auth';
import { PageHeader } from '../AdminLayout';
import { EVENT_LAYOUT_GROUPS } from '@shared/eventLayouts';
import type { EventTheme } from '@shared/schemas/eventTheme';
import { applyTheme } from '../themes/applyTheme';
import { buildLayout, startersFor, type Orientation, type Starter } from './starters';

export function TemplateStatusBadge({ status }: { status: TemplateStatus }) {
  if (status === 'enabled') return <Badge tone="palm" dot>Enabled</Badge>;
  if (status === 'disabled') return <Badge tone="neutral">Disabled</Badge>;
  if (status === 'archived') return <Badge>Archived</Badge>;
  return <Badge tone="sunset">Draft</Badge>;
}

type Tab = 'templates' | 'collections' | 'sizes';

export function TemplateLibraryPage() {
  const [tab, setTab] = useState<Tab>('templates');
  return (
    <>
      <PageHeader title="Template Library" subtitle="Your designs, organized into collections. Only enabled templates on approved print sizes reach customers." />
      <Tabs
        tabs={[
          { value: 'templates', label: 'Templates' },
          { value: 'collections', label: 'Collections' },
          { value: 'sizes', label: 'Print sizes' }
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'templates' && <TemplatesTab />}
      {tab === 'collections' && <CollectionsTab />}
      {tab === 'sizes' && <SizesTab />}
    </>
  );
}

/* ================= Templates ================= */
function TemplatesTab() {
  const nav = useNavigate();
  const toast = useToast();
  const canManage = useCan('templates.manage');
  const [collectionId, setCollectionId] = useState<string>('all');
  const [status, setStatus] = useState<'current' | TemplateStatus>('current');
  const [search, setSearch] = useState('');
  const collections = useApi('collections:list', { includeArchived: false });
  const list = useApi('templates:list', { collectionId, status, search });
  const products = useApi('products:list', { includeArchived: false });
  const [creating, setCreating] = useState(false);
  const [editingColl, setEditingColl] = useState<TemplateCollection | null>(null);
  const [deletingColl, setDeletingColl] = useState<TemplateCollection | null>(null);
  const [renaming, setRenaming] = useState<TemplateSummary | null>(null);
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);

  /** Runs an action; a result of `false` means the user cancelled (no toast). */
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      if ((await fn()) === false) return;
      toast(ok);
      await list.reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  return (
    <div className="library">
      <aside className="library__side">
        <button type="button" className={`coll-item${collectionId === 'all' ? ' is-active' : ''}`} onClick={() => setCollectionId('all')}>
          <span className="coll-dot" style={{ background: 'var(--sqc-navy)' }} /> All templates
        </button>
        {collections.data?.map((c) => (
          <div key={c.id} className={`coll-row${collectionId === c.id ? ' is-active' : ''}`}>
            <button type="button" className={`coll-item${collectionId === c.id ? ' is-active' : ''}`} onClick={() => setCollectionId(c.id)}>
              <span className="coll-dot" style={{ background: c.accentColor }} /> <span className="coll-item__name">{c.name}</span>
              <span className="coll-item__count">{c.templateCount}</span>
            </button>
            {canManage && (
              <span className="coll-row__tools">
                <button type="button" className="icon-btn" aria-label={`Rename ${c.name}`} title="Rename" onClick={() => setEditingColl(c)}>
                  <Icon name="edit" size={15} />
                </button>
                <button type="button" className="icon-btn icon-btn--danger" aria-label={`Delete ${c.name}`} title="Delete" onClick={() => setDeletingColl(c)}>
                  <Icon name="trash" size={15} />
                </button>
              </span>
            )}
          </div>
        ))}
        <button type="button" className={`coll-item${collectionId === 'none' ? ' is-active' : ''}`} onClick={() => setCollectionId('none')}>
          <span className="coll-dot" style={{ background: 'var(--color-border-strong)' }} /> No collection
        </button>
      </aside>
      <div className="library__main">
        <div className="toolbar">
          <Segmented
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'current', label: 'All current' },
              { value: 'enabled', label: 'Enabled' },
              { value: 'draft', label: 'Drafts' },
              { value: 'disabled', label: 'Disabled' },
              { value: 'archived', label: 'Archived' }
            ]}
          />
          <div className="row">
            <label className="search search--sm">
              <Icon name="search" size={18} />
              <input className="input" placeholder="Search templates" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search templates" />
            </label>
            {canManage && (
              <>
                <Button
                  icon="folder"
                  onClick={() =>
                    void act(async () => {
                      const r = await api('templates:importFile');
                      if (!r) return false;
                      if (r.createdFormat) toast('This template uses a new print size. It was added as not approved.', 'error');
                      nav(`/template-editor/${r.template.id}`);
                    }, 'Template imported as a draft')
                  }
                >
                  Import file
                </Button>
                <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                  New template
                </Button>
              </>
            )}
          </div>
        </div>

        {!list.data ? (
          <Spinner />
        ) : list.data.length === 0 ? (
          <div className="card">
            <EmptyState
              icon="library"
              title={search || status !== 'current' ? 'No templates match' : 'No templates in this view yet'}
              action={canManage && !search ? <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>New template</Button> : undefined}
            >
              Start from a layout for your 2×6 strips or 4R prints, then add your artwork when it is ready.
            </EmptyState>
          </div>
        ) : (
          <div className="tpl-grid">
            {list.data.map((t) => (
              <TemplateCard
                key={t.id}
                t={t}
                hidden={products.data ? hiddenReason(t, products.data) : null}
                canManage={canManage}
                act={act}
                onOpen={() => nav(`/template-editor/${t.id}`)}
                onRename={() => setRenaming(t)}
                onDelete={() => setDeleting(t)}
              />
            ))}
          </div>
        )}
      </div>
      {renaming && (
        <RenameModal
          title="Rename template"
          label="Template name"
          initial={renaming.name}
          onClose={() => setRenaming(null)}
          onSave={async (name) => {
            await api('templates:rename', { id: renaming.id, name });
            toast('Template renamed');
            setRenaming(null);
            await list.reload();
          }}
        />
      )}
      {deleting && (
        <ConfirmDeleteModal
          title={`Delete "${deleting.name}"?`}
          confirmLabel="Delete template"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api('templates:delete', { id: deleting.id });
            toast('Template deleted');
            setDeleting(null);
            await Promise.all([list.reload(), collections.reload()]);
          }}
        >
          <p>It disappears from the library, the booth screen, events and the customer app. This can't be undone here.</p>
          <p className="field__hint">Photos and reprints from past sessions that used it keep working. To hide it for a while instead, use Archive.</p>
        </ConfirmDeleteModal>
      )}
      {editingColl && (
        <CollectionModal
          collection={editingColl}
          nextOrder={editingColl.sortOrder}
          onClose={() => setEditingColl(null)}
          onSaved={async () => {
            setEditingColl(null);
            await Promise.all([collections.reload(), list.reload()]);
          }}
        />
      )}
      {deletingColl && (
        <ConfirmDeleteModal
          title={`Delete the "${deletingColl.name}" collection?`}
          confirmLabel="Delete collection"
          onClose={() => setDeletingColl(null)}
          onConfirm={async () => {
            const r = await api('collections:delete', { id: deletingColl.id });
            toast(r.movedTemplates ? `Collection deleted. ${r.movedTemplates} template${r.movedTemplates === 1 ? '' : 's'} moved to No collection` : 'Collection deleted');
            if (collectionId === deletingColl.id) setCollectionId('all');
            setDeletingColl(null);
            await Promise.all([collections.reload(), list.reload()]);
          }}
        >
          <DeleteCollectionText c={deletingColl} />
        </ConfirmDeleteModal>
      )}
      {creating && collections.data && (
        <NewTemplateModal
          collections={collections.data}
          defaultCollectionId={collectionId !== 'all' && collectionId !== 'none' ? collectionId : null}
          onClose={() => setCreating(false)}
          onCreated={(id) => nav(`/template-editor/${id}`)}
        />
      )}
    </div>
  );
}

function TemplateCard({
  t,
  hidden,
  canManage,
  act,
  onOpen,
  onRename,
  onDelete
}: {
  t: TemplateSummary;
  /** Why walk-in guests don't see it although it is enabled. */
  hidden: HiddenReason | null;
  canManage: boolean;
  act: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="tpl-card">
      <button type="button" className="tpl-card__thumb" onClick={onOpen} aria-label={`Open ${t.name}`}>
        {t.previewUrl ? <img src={t.previewUrl} alt="" /> : <Icon name="image" size={28} />}
      </button>
      <div className="tpl-card__body">
        <div className="row row--between">
          <span className="tpl-card__title">
            <strong className="tpl-card__name">{t.name}</strong>
            {canManage && (
              <button type="button" className="icon-btn" aria-label={`Rename ${t.name}`} title="Rename" onClick={onRename}>
                <Icon name="edit" size={15} />
              </button>
            )}
          </span>
          <TemplateStatusBadge status={t.status} />
        </div>
        <span className="field__hint">
          {t.formatName}
          {!t.formatEnabled && ' (not approved)'} · {t.orientation} · {t.photoSlots} photo{t.photoSlots === 1 ? '' : 's'} · v{t.currentVersion}
        </span>
        <div className="row">
          {t.collectionName && <Badge tone="ocean">{t.collectionName}</Badge>}
          <Badge tone={t.visibility === 'public' ? 'teal' : 'coral'}>{t.visibility === 'public' ? 'Public' : 'Private'}</Badge>
          {t.eventCount > 0 && <Badge>{t.eventCount} event{t.eventCount === 1 ? '' : 's'}</Badge>}
        </div>
        {canManage && t.visibility === 'public' && (
          <div className="tpl-card__for" role="group" aria-label={`Suggest ${t.name} for`}>
            <span className="field__hint">Suggest for</span>
            {PARTIES.map((p) => {
              const on = t.parties.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  className="tpl-for"
                  aria-pressed={on}
                  onClick={() =>
                    void act(
                      () => api('templates:setParties', { id: t.id, parties: on ? t.parties.filter((x) => x !== p) : [...t.parties, p] }),
                      on ? `No longer suggested for ${PARTY_LABEL[p]}` : `Suggested for ${PARTY_LABEL[p]}`
                    )
                  }
                >
                  {PARTY_LABEL[p]}
                </button>
              );
            })}
          </div>
        )}
        {hidden && (
          <span className="tpl-card__hidden">
            Not on the booth: {hidden.text}. {hidden.link && <Link to={hidden.link}>Open Products</Link>}
          </span>
        )}
        {canManage && (
          <div className="row tpl-card__actions">
            <Button size="sm" variant="secondary" icon="edit" onClick={onOpen}>
              Edit
            </Button>
            {t.status === 'enabled' && (
              <Button size="sm" variant="ghost" onClick={() => void act(() => api('templates:setStatus', { id: t.id, status: 'disabled' }), 'Template disabled')}>
                Disable
              </Button>
            )}
            {(t.status === 'draft' || t.status === 'disabled') && (
              <Button size="sm" variant="ghost" icon="check" onClick={() => void act(() => api('templates:setStatus', { id: t.id, status: 'enabled' }), 'Template enabled')}>
                Enable
              </Button>
            )}
            <Button size="sm" variant="ghost" icon="copy" aria-label={`Duplicate ${t.name}`} onClick={() => void act(() => api('templates:duplicate', { id: t.id }), 'Template duplicated as a draft')}>
              Duplicate
            </Button>
            <Button size="sm" variant="ghost" aria-label={`Export ${t.name}`} onClick={() => void act(async () => (await api('templates:exportFile', { id: t.id })).saved, 'Template file saved')}>
              Export
            </Button>
            {t.status === 'archived' ? (
              <Button size="sm" variant="ghost" icon="restore" onClick={() => void act(() => api('templates:setStatus', { id: t.id, status: 'draft' }), 'Template restored as a draft')}>
                Restore
              </Button>
            ) : (
              <Button size="sm" variant="ghost" icon="archive" aria-label={`Archive ${t.name}`} onClick={() => void act(() => api('templates:setStatus', { id: t.id, status: 'archived' }), 'Template archived')}>
                Archive
              </Button>
            )}
            <Button size="sm" variant="ghost" icon="trash" className="btn--danger-text" aria-label={`Delete ${t.name}`} onClick={onDelete}>
              Delete
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function StarterThumb({ format, starter, orientation, theme }: { format: PrintFormat; starter: Starter; orientation: Orientation; theme?: EventTheme | null }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const layout = buildLayout(format, starter, orientation);
    void renderToPng(theme && starter.eventGroup ? applyTheme(layout, starter.id, theme) : layout, theme?.assetUrls ?? {}, { scale: 1, maxSide: 180, includeBleed: false, labelPlaceholders: true }).then((s) => alive && setSrc(s));
    return () => {
      alive = false;
    };
  }, [format, starter, orientation, theme]);
  return src ? <img src={src} alt="" /> : <span className="spinner" />;
}

function NewTemplateModal({
  collections,
  defaultCollectionId,
  onClose,
  onCreated
}: {
  collections: TemplateCollection[];
  defaultCollectionId: string | null;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const toast = useToast();
  const formats = useApi('formats:list');
  const themes = useApi('eventThemes:list');
  const [themeId, setThemeId] = useState('');
  const approved = useMemo(() => formats.data?.filter((f) => f.enabled) ?? [], [formats.data]);
  const [name, setName] = useState('');
  const [collectionId, setCollectionId] = useState<string>(defaultCollectionId ?? '');
  const [formatId, setFormatId] = useState('');
  const [starterId, setStarterId] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!formatId && approved[0]) setFormatId(approved[0].id);
  }, [approved, formatId]);
  const format = approved.find((f) => f.id === formatId);
  const theme = themes.data?.find((t) => t.id === themeId) ?? null;
  const allStarters = format ? startersFor(format) : [];
  const hasEventLayouts = allStarters.some((s) => s.eventGroup);
  // A chosen theme keeps only the event layouts of the formats it has artwork for.
  const starters = allStarters.filter((s) => !s.eventGroup || !theme || theme.groups.some((g) => EVENT_LAYOUT_GROUPS[g].label === s.eventGroup));
  const starter = starters.find((s) => s.id === starterId) ?? starters[0];
  const starterGroups = [...new Set(starters.map((s) => s.eventGroup ?? ''))];

  const create = async () => {
    if (!format || !starter) return;
    setBusy(true);
    setErrors({});
    try {
      const plain = buildLayout(format, starter);
      const used = starter.eventGroup ? theme : null;
      const layout = used ? applyTheme(plain, starter.id, used) : plain;
      const previewPng = await renderToPng(layout, used?.assetUrls ?? {}, { scale: 1, maxSide: 640, includeBleed: false, labelPlaceholders: true });
      const t = await api('templates:save', {
        id: null,
        input: { meta: { name, description: '', collectionId: collectionId || null, visibility: starter.eventGroup ? 'private' : 'public' }, formatId: format.id, layout, permissions: DEFAULT_PERMISSIONS, note: `Created from "${starter.name}" layout${used ? ` with "${used.name}" theme` : ''}`.slice(0, 200), previewPng }
      });
      toast('Template created as a draft');
      onCreated(t.id);
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        toast(e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New template"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!format || name.trim().length < 2} onClick={() => void create()}>
            Create and open editor
          </Button>
        </>
      }
    >
      {!formats.data ? (
        <Spinner />
      ) : approved.length === 0 ? (
        <Alert tone="warn">Approve a print size first (Template Library → Print sizes).</Alert>
      ) : (
        <div className="stack">
          <TextField label="Template name" value={name} onChange={(e) => setName(e.target.value)} error={errors['meta.name']} autoFocus placeholder="e.g. Paliton Sunset Strip" />
          <div className="form-grid">
            <SelectField label="Collection" value={collectionId} onChange={(e) => setCollectionId(e.target.value)} options={[{ value: '', label: 'No collection' }, ...collections.map((c) => ({ value: c.id, label: c.name }))]} />
            <SelectField label="Print size" value={formatId} onChange={(e) => { setFormatId(e.target.value); setStarterId(''); }} options={approved.map((f) => ({ value: f.id, label: f.name }))} />
          </div>
          {hasEventLayouts && !!themes.data?.some((t) => t.enabled) && (
            <SelectField
              label="Event theme (optional)"
              hint={theme && !starters.some((s) => s.eventGroup) ? 'This theme has no artwork for this print size. Choose another size or theme.' : 'For event layouts only: adds the theme’s artwork, colors and font.'}
              value={themeId}
              onChange={(e) => setThemeId(e.target.value)}
              options={[{ value: '', label: 'No theme' }, ...themes.data.filter((t) => t.enabled).map((t) => ({ value: t.id, label: t.name }))]}
            />
          )}
          {format && (
            <div className="field">
              <span className="field__label">Starting layout</span>
              <div className="starter-groups" role="radiogroup" aria-label="Starting layout">
                {starterGroups.map((g) => (
                  <Fragment key={g}>
                    {g && (
                      <>
                        <h3 className="starter-group">Event layouts · {g}</h3>
                        <span className="field__hint">Private: guests see these only at events you add them to, never in Tourist Mode or the customer app.</span>
                      </>
                    )}
                    <div className="starter-grid">
                      {starters
                        .filter((s) => (s.eventGroup ?? '') === g)
                        .map((s) => (
                          <button key={s.id} type="button" role="radio" aria-checked={s.id === starter?.id} className={`starter${s.id === starter?.id ? ' is-on' : ''}`} onClick={() => setStarterId(s.id)}>
                            <span className="starter__thumb">
                              <StarterThumb format={format} starter={s} orientation={s.orientation} theme={theme} />
                            </span>
                            <strong>{s.name}</strong>
                            <span className="field__hint">{s.description}</span>
                          </button>
                        ))}
                    </div>
                  </Fragment>
                ))}
              </div>
              <span className="field__hint">Layouts contain photo placeholders and text only. Add your own artwork in the editor.</span>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ================= Collections ================= */
function CollectionsTab() {
  const toast = useToast();
  const canManage = useCan('templates.manage');
  const list = useApi('collections:list', { includeArchived: true });
  const [editing, setEditing] = useState<TemplateCollection | 'new' | null>(null);
  const [deletingColl, setDeletingColl] = useState<TemplateCollection | null>(null);
  return (
    <>
      {deletingColl && (
        <ConfirmDeleteModal
          title={`Delete the "${deletingColl.name}" collection?`}
          confirmLabel="Delete collection"
          onClose={() => setDeletingColl(null)}
          onConfirm={async () => {
            const r = await api('collections:delete', { id: deletingColl.id });
            toast(r.movedTemplates ? `Collection deleted. ${r.movedTemplates} template${r.movedTemplates === 1 ? '' : 's'} moved to No collection` : 'Collection deleted');
            setDeletingColl(null);
            await list.reload();
          }}
        >
          <DeleteCollectionText c={deletingColl} />
        </ConfirmDeleteModal>
      )}
      <div className="toolbar">
        <p className="page-sub">Add as many collections as you like. Archiving a collection hides it, but keeps its templates.</p>
        {canManage && (
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
            New collection
          </Button>
        )}
      </div>
      {!list.data ? (
        <Spinner />
      ) : (
        <div className="coll-grid">
          {list.data.map((c) => (
            <div key={c.id} className={`card coll-card${c.status === 'archived' ? ' is-archived' : ''}`}>
              <div className="coll-card__band" style={{ background: c.accentColor }} />
              <div className="coll-card__body">
                <div className="row row--between">
                  <h3 className="coll-card__name">{c.name}</h3>
                  {c.status === 'archived' ? <Badge>Archived</Badge> : <Badge tone="teal">{c.templateCount} template{c.templateCount === 1 ? '' : 's'}</Badge>}
                </div>
                <p className="page-sub">{c.description || 'No description'}</p>
                {canManage && (
                  <div className="row">
                    <Button size="sm" icon="edit" onClick={() => setEditing(c)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={c.status === 'archived' ? 'restore' : 'archive'}
                      onClick={async () => {
                        try {
                          await api('collections:setStatus', { id: c.id, status: c.status === 'archived' ? 'active' : 'archived' });
                          await list.reload();
                          toast(c.status === 'archived' ? 'Collection restored' : 'Collection archived');
                        } catch (e) {
                          toast(e instanceof ApiError ? e.message : String(e), 'error');
                        }
                      }}
                    >
                      {c.status === 'archived' ? 'Restore' : 'Archive'}
                    </Button>
                    <Button size="sm" variant="ghost" icon="trash" className="btn--danger-text" aria-label={`Delete ${c.name}`} onClick={() => setDeletingColl(c)}>
                      Delete
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <CollectionModal
          collection={editing === 'new' ? null : editing}
          nextOrder={(list.data?.length ?? 0) * 10 + 10}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await list.reload();
          }}
        />
      )}
    </>
  );
}

function DeleteCollectionText({ c }: { c: TemplateCollection }) {
  return (
    <p>
      {c.templateCount > 0
        ? `Its ${c.templateCount} template${c.templateCount === 1 ? '' : 's'} won't be deleted. They move to "No collection".`
        : 'It has no templates.'}
    </p>
  );
}

function RenameModal({ title, label, initial, onClose, onSave }: { title: string; label: string; initial: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const toast = useToast();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await onSave(name.trim());
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.fields.name ?? e.message);
        toast(e.message, 'error');
      } else toast(String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim() || name.trim() === initial} onClick={() => void save()}>
            Save name
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && name.trim() !== initial) void save();
        }}
      >
        <TextField label={label} value={name} onChange={(e) => setName(e.target.value)} error={error} autoFocus maxLength={80} />
      </form>
    </Modal>
  );
}

function ConfirmDeleteModal({
  title,
  confirmLabel,
  children,
  onClose,
  onConfirm
}: {
  title: string;
  confirmLabel: string;
  children: ReactNode;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            icon="trash"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } catch (e) {
                toast(e instanceof ApiError ? e.message : String(e), 'error');
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="stack">{children}</div>
    </Modal>
  );
}

function CollectionModal({ collection, nextOrder, onClose, onSaved }: { collection: TemplateCollection | null; nextOrder: number; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: collection?.name ?? '',
    description: collection?.description ?? '',
    accentColor: collection?.accentColor ?? '#03AE9E',
    sortOrder: collection?.sortOrder ?? nextOrder
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <Modal
      title={collection ? 'Edit collection' : 'New collection'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={async () => {
              try {
                await api('collections:save', { id: collection?.id ?? null, input: f });
                toast(collection ? 'Collection saved' : 'Collection created');
                onSaved();
              } catch (e) {
                if (e instanceof ApiError) {
                  setErrors(e.fields);
                  toast(e.message, 'error');
                }
              }
            }}
          >
            Save collection
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="Collection name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} autoFocus />
        <TextAreaField label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} error={errors.description} />
        <div className="form-grid">
          <ColorField label="Accent color" value={f.accentColor} onValue={(v) => setF({ ...f, accentColor: v })} error={errors.accentColor} />
          <NumberField label="Sort order" value={f.sortOrder} onValue={(n) => setF({ ...f, sortOrder: n })} min={0} max={9999} hint="Lower numbers show first" />
        </div>
      </div>
    </Modal>
  );
}

/* ================= Print sizes ================= */
const KIND_LABEL: Record<PrintFormat['kind'], string> = {
  strip: 'Photo strip',
  photo: 'Photo print',
  square: 'Square',
  postcard: 'Postcard',
  badge: 'Badge',
  magnet: 'Magnet',
  custom: 'Custom'
};

function SizesTab() {
  const toast = useToast();
  const canManage = useCan('settings.manage');
  const list = useApi('formats:list');
  const [editing, setEditing] = useState<PrintFormat | 'new' | null>(null);
  const inch = (mm: number) => (mm / 25.4).toFixed(2).replace(/\.?0+$/, '');
  return (
    <>
      <Alert tone="info">
        Customers can only use templates on <strong>approved</strong> sizes. New sizes, including badges and magnets, start as not approved. Bleed and safe
        margins are starting values: confirm them with a test print once the printer is chosen.
      </Alert>
      <div className="toolbar">
        <span />
        {canManage && (
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
            Add print size
          </Button>
        )}
      </div>
      <Card bodyClassName="card__body--flush">
        {!list.data ? (
          <div className="pad"><Spinner /></div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Size</th>
                <th>Finished size</th>
                <th>Print pixels</th>
                <th>Bleed / safe</th>
                <th>Templates</th>
                <th className="t-right">Approved for customers</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((f) => (
                <tr key={f.id}>
                  <td>
                    <strong>{f.name}</strong>
                    <div className="field__hint">{KIND_LABEL[f.kind]}</div>
                  </td>
                  <td className="nowrap">
                    {f.widthMm} × {f.heightMm} mm
                    <div className="field__hint">
                      {inch(f.widthMm)} × {inch(f.heightMm)} in
                    </div>
                  </td>
                  <td className="nowrap">
                    {f.widthPx} × {f.heightPx}
                    <div className="field__hint">{f.dpi} dpi</div>
                  </td>
                  <td className="nowrap">
                    {f.bleedMm} mm / {f.safeMm} mm
                  </td>
                  <td>{f.templateCount}</td>
                  <td className="t-right">
                    <div className="row row--end">
                      {canManage && (
                        <Button size="sm" variant="ghost" icon="edit" onClick={() => setEditing(f)} aria-label={`Edit ${f.name}`}>
                          Edit
                        </Button>
                      )}
                      <div className="inline-toggle">
                        <Toggle
                          label={<span className="visually-hidden">Approve {f.name}</span>}
                          checked={f.enabled}
                          disabled={!canManage}
                          onChange={async (v) => {
                            try {
                              await api('formats:setEnabled', { id: f.id, enabled: v });
                              await list.reload();
                              toast(v ? `${f.name} approved` : `${f.name} no longer offered to customers`);
                            } catch (e) {
                              toast(e instanceof ApiError ? e.message : String(e), 'error');
                            }
                          }}
                        />
                      </div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {editing && <SizeModal format={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await list.reload(); }} />}
    </>
  );
}

function SizeModal({ format, onClose, onSaved }: { format: PrintFormat | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<PrintFormatInput>(
    format
      ? { name: format.name, kind: format.kind, widthMm: format.widthMm, heightMm: format.heightMm, dpi: format.dpi, bleedMm: format.bleedMm, safeMm: format.safeMm, notes: format.notes }
      : { name: '', kind: 'custom', widthMm: 101.6, heightMm: 101.6, dpi: 300, bleedMm: 0, safeMm: 3, notes: '' }
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const decimal = (label: string, key: 'widthMm' | 'heightMm' | 'bleedMm' | 'safeMm', hint: string) => (
    <TextField
      label={label}
      inputMode="decimal"
      value={String(f[key])}
      hint={hint}
      error={errors[key]}
      onChange={(e) => {
        const v = Number(e.target.value.replace(',', '.'));
        if (!Number.isNaN(v)) setF({ ...f, [key]: v });
      }}
    />
  );
  return (
    <Modal
      title={format ? 'Edit print size' : 'Add print size'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={async () => {
              try {
                await api('formats:save', { id: format?.id ?? null, input: f });
                toast(format ? 'Print size saved' : 'Print size added (not approved yet)');
                onSaved();
              } catch (e) {
                if (e instanceof ApiError) {
                  setErrors(e.fields);
                  toast(e.message, 'error');
                }
              }
            }}
          >
            Save size
          </Button>
        </>
      }
    >
      <div className="stack">
        {!format && <Alert tone="warn">Only add sizes you can actually print. New sizes are not offered to customers until you approve them.</Alert>}
        <div className="form-grid">
          <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errors.name} autoFocus />
          <SelectField label="Kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as PrintFormat['kind'] })} options={PRINT_FORMAT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
          {decimal('Width (mm)', 'widthMm', '1 inch = 25.4 mm')}
          {decimal('Height (mm)', 'heightMm', 'Portrait orientation')}
          <NumberField label="Resolution" value={f.dpi} onValue={(n) => setF({ ...f, dpi: n })} min={150} max={600} suffix="dpi" error={errors.dpi} />
          {decimal('Bleed (mm)', 'bleedMm', 'Extra artwork past the trim')}
          {decimal('Safe margin (mm)', 'safeMm', 'Keep text inside this')}
        </div>
        <TextAreaField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
      </div>
    </Modal>
  );
}
