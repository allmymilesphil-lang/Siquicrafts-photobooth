import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EVENT_LAYOUT_GROUPS } from '@shared/eventLayouts';
import { FALLBACK_CATEGORY_ID, type EventCategory } from '@shared/schemas/eventTheme';
import { Alert, Badge, Button, Card, EmptyState, Modal, SelectField, Spinner, Tabs, TextField, useToast } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import './themes.css';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Event themes (uploaded artwork and colors) and the event categories that organize them. */
export function ThemesPage() {
  const [tab, setTab] = useState<'themes' | 'categories'>('themes');
  const nav = useNavigate();
  const canEdit = useCan('templates.manage');
  return (
    <>
      <PageHeader
        title="Event Themes"
        subtitle="Your artwork and colors for events. Each theme works with any event layout. Booth only: never shown in the customer app."
        actions={
          canEdit &&
          tab === 'themes' && (
            <Button variant="primary" icon="plus" onClick={() => nav('/themes/new')}>
              New theme
            </Button>
          )
        }
      />
      <Tabs
        tabs={[
          { value: 'themes', label: 'Themes' },
          { value: 'categories', label: 'Categories' }
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'themes' ? <ThemesTab /> : <CategoriesTab />}
    </>
  );
}

function ThemesTab() {
  const themes = useApi('eventThemes:list');
  const categories = useApi('eventCategories:list');
  const [category, setCategory] = useState('all');
  if (themes.error) return <Alert tone="error">{themes.error.message}</Alert>;
  if (!themes.data || !categories.data) return <Spinner />;
  const shown = themes.data.filter((t) => category === 'all' || t.categoryId === category);
  return (
    <>
      <div className="filters">
        <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value)} options={[{ value: 'all', label: 'All categories' }, ...categories.data.map((c) => ({ value: c.id, label: `${c.name} (${c.themeCount})` }))]} />
      </div>
      {shown.length === 0 ? (
        <EmptyState icon="party" title={themes.data.length ? 'No themes in this category' : 'No themes yet'}>
          A theme holds your own background, overlay and decoration images. Upload them once and use them with every photo layout.
        </EmptyState>
      ) : (
        <div className="theme-grid">
          {shown.map((t) => (
            <Link key={t.id} to={`/themes/${t.id}`} className={`theme-card${t.enabled ? '' : ' is-off'}`}>
              <span className="theme-card__cover">{t.coverUrl ? <img src={t.coverUrl} alt="" /> : <Icon name="image" size={28} title="No cover image yet" />}</span>
              <span className="theme-card__text">
                <strong>{t.name}</strong>
                <span className="field__hint">{categories.data!.find((c) => c.id === t.categoryId)?.name}</span>
                <span className="field__hint">{t.groups.map((g) => EVENT_LAYOUT_GROUPS[g].label).join(' · ')}</span>
                {!t.enabled && (
                  <span>
                    <Badge>Off</Badge>
                  </span>
                )}
              </span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

function CategoriesTab() {
  const toast = useToast();
  const list = useApi('eventCategories:list');
  const canEdit = useCan('events.manage');
  const [editing, setEditing] = useState<EventCategory | 'new' | null>(null);
  const [removing, setRemoving] = useState<EventCategory | null>(null);
  const [busy, setBusy] = useState(false);
  if (list.error) return <Alert tone="error">{list.error.message}</Alert>;
  if (!list.data) return <Spinner />;
  const fallback = list.data.find((c) => c.id === FALLBACK_CATEGORY_ID)?.name ?? '';
  const remove = async (c: EventCategory) => {
    setBusy(true);
    try {
      list.setData(await api('eventCategories:delete', { id: c.id }));
      toast('Category removed');
      setRemoving(null);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Card
        title="Event categories"
        subtitle="Used by events and themes"
        bodyClassName="card__body--flush"
        actions={
          canEdit && (
            <Button size="sm" icon="plus" onClick={() => setEditing('new')}>
              Add category
            </Button>
          )
        }
      >
        {list.data.map((c) => (
          <div key={c.id} className="cat-row">
            <span className="cat-row__name">{c.name}</span>
            <span className="field__hint">
              {plural(c.eventCount, 'event')} · {plural(c.themeCount, 'theme')}
            </span>
            {canEdit && (
              <>
                <Button size="sm" variant="ghost" icon="edit" aria-label={`Rename ${c.name}`} onClick={() => setEditing(c)}>
                  Rename
                </Button>
                <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove ${c.name}`} disabled={c.id === FALLBACK_CATEGORY_ID} title={c.id === FALLBACK_CATEGORY_ID ? 'Events and themes of removed categories move here' : undefined} onClick={() => setRemoving(c)}>
                  Remove
                </Button>
              </>
            )}
          </div>
        ))}
      </Card>
      {editing && (
        <CategoryModal
          category={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(d) => {
            list.setData(d);
            setEditing(null);
          }}
        />
      )}
      {removing && (
        <Modal
          title={`Remove "${removing.name}"?`}
          onClose={() => setRemoving(null)}
          actions={
            <>
              <Button onClick={() => setRemoving(null)}>Cancel</Button>
              <Button variant="danger" loading={busy} onClick={() => void remove(removing)}>
                Remove category
              </Button>
            </>
          }
        >
          <p>
            {removing.eventCount + removing.themeCount > 0
              ? `Its ${plural(removing.eventCount, 'event')} and ${plural(removing.themeCount, 'theme')} are kept and move to "${fallback}".`
              : 'No events or themes use it.'}
          </p>
        </Modal>
      )}
    </>
  );
}

function CategoryModal({ category, onClose, onSaved }: { category: EventCategory | null; onClose: () => void; onSaved: (all: EventCategory[]) => void }) {
  const toast = useToast();
  const [name, setName] = useState(category?.name ?? '');
  const [err, setErr] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setErr(undefined);
    try {
      const all = await api('eventCategories:save', { id: category?.id ?? null, input: { name } });
      toast(category ? 'Category renamed' : 'Category added');
      onSaved(all);
    } catch (e) {
      setErr(e instanceof ApiError ? (e.fields.name ?? e.message) : String(e));
      setSaving(false);
    }
  };
  return (
    <Modal
      title={category ? 'Rename category' : 'Add category'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={saving} disabled={name.trim().length < 2} onClick={() => void save()}>
            {category ? 'Save' : 'Add category'}
          </Button>
        </>
      }
    >
      <TextField label="Category name" value={name} onChange={(e) => setName(e.target.value)} error={err} maxLength={40} autoFocus />
    </Modal>
  );
}
