import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { type BoothEvent, type EventInput, type ScheduleSlot } from '@shared/schemas/event';
import type { AssetKind } from '@shared/schemas/assets';
import { formatManilaDateTime } from '@shared/util/time';
import {
  Alert,
  Badge,
  Button,
  Card,
  ColorField,
  NumberField,
  SelectField,
  Spinner,
  TextAreaField,
  TextField,
  Toggle,
  useToast
} from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { useCan } from '../auth';
import { PageHeader } from '../AdminLayout';
import { StatusBadge } from './EventsPage';
import { DeliveryEditor, RetentionEditor, SessionConfigEditor } from './SessionConfigEditor';
import { WelcomePreview } from '../../kiosk/WelcomeScreen';
import { RoutesEditor } from '../production/PrintManagerPage';
import { EventDesignsCard } from '../events/EventDesignsCard';
import { refreshDesigns } from '../events/designs';
import '../themes/themes.css';
import { formatPeso } from '@shared/util/money';

function toInput(e: BoothEvent): EventInput {
  const { id: _i, status: _s, createdAt: _c, updatedAt: _u, archivedAt: _a, ...input } = e;
  return input;
}

export function EventEditorPage() {
  const { id } = useParams();
  const isNew = !id;
  const nav = useNavigate();
  const toast = useToast();
  const canManage = useCan('events.manage');
  const mode = useApi('mode:get');
  const settings = useApi('settings:getAll');
  const categories = useApi('eventCategories:list');
  const [event, setEvent] = useState<BoothEvent | null>(null);
  const [form, setForm] = useState<EventInput | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const e = isNew ? await api('events:defaults') : await api('events:get', { id: id! });
        if (cancelled) return;
        setEvent(e);
        setForm(toInput(e));
        setDirty(false);
        const ids = [e.branding.welcomeArtworkAssetId, e.branding.logoAssetId].filter(Boolean) as string[];
        const urls: Record<string, string> = {};
        for (const a of ids) urls[a] = (await api('assets:get', { id: a })).url;
        if (!cancelled) setAssetUrls(urls);
      } catch (err) {
        if (!cancelled) setFormError(err instanceof ApiError ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, isNew]);

  if (formError && !form) return <Alert tone="error">{formError}</Alert>;
  if (!form || !event || !settings.data) return <Spinner />;

  const archived = event.status === 'archived';
  const readOnly = archived || !canManage;
  const isLive = !!id && mode.data?.activeEventId === id;
  const update = (patch: Partial<EventInput>) => {
    setForm({ ...form, ...patch });
    setDirty(true);
  };
  const updateDetails = (patch: Partial<EventInput['details']>) => update({ details: { ...form.details, ...patch } });
  const updateBooth = (patch: Partial<EventInput['booth']>) => update({ booth: { ...form.booth, ...patch } });
  const updateBranding = (patch: Partial<EventInput['branding']>) => update({ branding: { ...form.branding, ...patch } });

  const save = async () => {
    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      const saved = isNew ? await api('events:create', form) : await api('events:update', { id: id!, input: form });
      setEvent(saved);
      setForm(toInput(saved));
      setDirty(false);
      const redone = isNew
        ? 0
        : await refreshDesigns(saved).catch((e) => {
            toast(`The event is saved, but its designs could not be updated: ${e instanceof Error ? e.message : String(e)}. Save the event again to retry.`, 'error');
            setDirty(true);
            return -1;
          });
      if (redone >= 0) toast(isNew ? 'Event created as a draft' : redone ? `Event saved and ${redone} design${redone === 1 ? '' : 's'} updated` : 'Event saved');
      if (isNew) nav(`/events/${saved.id}`, { replace: true });
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        setFormError(e.message);
      } else setFormError(String(e));
      document.querySelector('.admin__content')?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const run = async (fn: () => Promise<BoothEvent | void>, ok: string) => {
    try {
      const r = await fn();
      if (r) {
        setEvent(r);
        setForm(toInput(r));
        setDirty(false);
      }
      toast(ok);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const importImage = async (kind: AssetKind, field: 'welcomeArtworkAssetId' | 'logoAssetId') => {
    try {
      const asset = await api('assets:importImage', { kind });
      if (!asset) return;
      setAssetUrls((u) => ({ ...u, [asset.id]: asset.url }));
      updateBranding({ [field]: asset.id });
      toast(`Imported ${asset.originalName}${asset.width ? ` (${asset.width}×${asset.height}px)` : ''}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };

  const setSlot = (i: number, patch: Partial<ScheduleSlot>) => update({ schedule: form.schedule.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  return (
    <>
      <div className="crumbs">
        <Link to="/events">
          <Icon name="back" size={16} /> Events
        </Link>
      </div>
      <PageHeader
        title={isNew ? 'New event' : form.name || 'Untitled event'}
        subtitle={isNew ? 'Set up branding and session rules. New events start as drafts.' : `Last saved ${formatManilaDateTime(event.updatedAt)}`}
        actions={
          !isNew && (
            <div className="row">
              <StatusBadge status={event.status} live={isLive} />
              <Link className="btn btn--secondary" to={`/events/${id}/dashboard`}>
                <Icon name="overview" size={18} /> Dashboard
              </Link>
              {canManage && event.status === 'draft' && (
                <Button icon="check" disabled={dirty} onClick={() => void run(() => api('events:setStatus', { id: id!, status: 'active' }), 'Event activated')}>
                  Activate
                </Button>
              )}
              {canManage && event.status === 'active' && !isLive && (
                <Button
                  variant="sunset"
                  icon="launch"
                  disabled={dirty}
                  onClick={() => void run(async () => void (await api('mode:set', { mode: 'event', eventId: id! })), 'This event is now live on the booth')}
                >
                  Use on booth
                </Button>
              )}
              {canManage && event.status === 'archived' && (
                <Button icon="restore" onClick={() => void run(() => api('events:setStatus', { id: id!, status: 'draft' }), 'Event restored as a draft')}>
                  Restore
                </Button>
              )}
              {canManage && (
                <Button
                  variant="ghost"
                  icon="copy"
                  onClick={() =>
                    void run(async () => {
                      const c = await api('events:duplicate', { id: id! });
                      nav(`/events/${c.id}`);
                    }, 'Event duplicated as a draft')
                  }
                >
                  Duplicate
                </Button>
              )}
            </div>
          )
        }
      />

      {archived && <Alert tone="warn">This event is archived. Restore it to make changes.</Alert>}
      {dirty && event.status === 'draft' && !isNew && <Alert tone="info">Save your changes before activating this event.</Alert>}
      {formError && <Alert tone="error">{formError}</Alert>}

      <fieldset className="editor" disabled={readOnly}>
        <Card title="Event details">
          <div className="form-grid">
            <TextField className="span-2" label="Event name" value={form.name} onChange={(e) => update({ name: e.target.value })} error={errors.name} placeholder="e.g. Santos–Reyes Wedding" />
            <SelectField
              label="Event category"
              value={form.eventType}
              onChange={(e) => update({ eventType: e.target.value })}
              options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
              error={errors.eventType}
            />
            <TextField label="Event date" type="date" value={form.eventDate} onChange={(e) => update({ eventDate: e.target.value })} error={errors.eventDate} />
            <TextField label="Location" value={form.location} onChange={(e) => update({ location: e.target.value })} error={errors.location} placeholder="Venue, town" />
            <TextField label="Organizer or client" value={form.organizerName} onChange={(e) => update({ organizerName: e.target.value })} error={errors.organizerName} />
            <TextField
              className="span-2"
              label="Organizer contact"
              value={form.organizerContact}
              onChange={(e) => update({ organizerContact: e.target.value })}
              error={errors.organizerContact}
              hint="Only what you need to coordinate the booking"
            />
            <TextAreaField className="span-2" label="Internal notes" value={form.notes} onChange={(e) => update({ notes: e.target.value })} error={errors.notes} hint="Visible to staff only" />
          </div>
        </Card>

        <Card title="Names and message on prints" subtitle="Optional. Fill in only what this event needs, then choose what each design shows.">
          <div className="form-grid">
            <TextField label="Bride's name" value={form.details.brideName} onChange={(e) => updateDetails({ brideName: e.target.value })} error={errors['details.brideName']} />
            <TextField label="Groom's name" value={form.details.groomName} onChange={(e) => updateDetails({ groomName: e.target.value })} error={errors['details.groomName']} />
            <TextField label="Celebrant" value={form.details.celebrant} onChange={(e) => updateDetails({ celebrant: e.target.value })} error={errors['details.celebrant']} />
            <TextField
              label="Birthday age"
              inputMode="numeric"
              value={form.details.age ?? ''}
              onChange={(e) => {
                const n = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                updateDetails({ age: n ? Number(n) : null });
              }}
              error={errors['details.age']}
              hint='Prints as "18th Birthday"'
            />
            <TextField className="span-2" label="Message or dedication" value={form.details.message} maxLength={120} onChange={(e) => updateDetails({ message: e.target.value })} error={errors['details.message']} hint="Up to 120 characters" />
          </div>
        </Card>

        <Card title="Branding and welcome screen" subtitle="What guests see when they walk up to the booth">
          <div className="branding">
            <div className="stack">
              <TextField label="Welcome title" value={form.branding.welcomeTitle} onChange={(e) => updateBranding({ welcomeTitle: e.target.value })} error={errors['branding.welcomeTitle']} />
              <TextAreaField label="Welcome message" value={form.branding.welcomeMessage} onChange={(e) => updateBranding({ welcomeMessage: e.target.value })} error={errors['branding.welcomeMessage']} />
              <div className="form-grid">
                <ColorField label="Main color" value={form.branding.primaryColor} onValue={(v) => updateBranding({ primaryColor: v })} error={errors['branding.primaryColor']} />
                <ColorField label="Accent color" value={form.branding.accentColor} onValue={(v) => updateBranding({ accentColor: v })} error={errors['branding.accentColor']} />
              </div>
              <AssetPicker
                label="Welcome screen artwork"
                hint="PNG or JPEG, ideally the size of the booth screen (e.g. 1920×1080)."
                url={form.branding.welcomeArtworkAssetId ? assetUrls[form.branding.welcomeArtworkAssetId] : undefined}
                onImport={() => void importImage('event_welcome_artwork', 'welcomeArtworkAssetId')}
                onClear={() => updateBranding({ welcomeArtworkAssetId: null })}
                disabled={readOnly}
              />
              <AssetPicker
                label="Event or client logo"
                hint="Logo or monogram, also for prints. Transparent PNG works best."
                url={form.branding.logoAssetId ? assetUrls[form.branding.logoAssetId] : undefined}
                onImport={() => void importImage('event_logo', 'logoAssetId')}
                onClear={() => updateBranding({ logoAssetId: null })}
                disabled={readOnly}
              />
            </div>
            <div className="preview-frame">
              <span className="eyebrow">Live preview</span>
              <WelcomePreview
                config={{
                  mode: 'event',
                  eventName: form.name,
                  welcomeTitle: form.branding.welcomeTitle || 'Welcome',
                  welcomeMessage: form.branding.welcomeMessage,
                  primaryColor: form.branding.primaryColor,
                  accentColor: form.branding.accentColor,
                  welcomeArtworkUrl: form.branding.welcomeArtworkAssetId ? (assetUrls[form.branding.welcomeArtworkAssetId] ?? null) : null,
                  logoUrl: form.branding.logoAssetId ? (assetUrls[form.branding.logoAssetId] ?? null) : null
                }}
              />
            </div>
          </div>
        </Card>

        <Card title="Booth flow" subtitle="How the booth runs at this event">
          <div className="stack">
            <div className="form-grid">
              <SelectField
                label="How many photos guests take"
                value={form.booth.photoCount}
                onChange={(e) => updateBooth({ photoCount: e.target.value as 'layout' | 'fixed' })}
                options={[
                  { value: 'layout', label: 'As many as the layout has' },
                  { value: 'fixed', label: 'Always the same number' }
                ]}
                hint={form.booth.photoCount === 'fixed' ? 'Set the number under "Photos to take" below.' : undefined}
              />
              {form.booth.photoCount === 'layout' && (
                <NumberField label="Extra photos to choose from" value={form.booth.extraShots} onValue={(n) => updateBooth({ extraShots: n })} min={0} max={7} hint="0 = no extras. With extras, guests pick their favourites. A session has at most 8 photos." error={errors['booth.extraShots']} />
              )}
              <SelectField
                label="Prints"
                value={form.booth.prints}
                onChange={(e) => updateBooth({ prints: e.target.value as 'included' | 'products' })}
                options={[
                  { value: 'included', label: 'Included in the event (no prices shown)' },
                  { value: 'products', label: 'Guests choose a product and price' }
                ]}
                hint={form.booth.prints === 'included' ? `Each session prints ${Math.max(1, form.sessionConfig.printQuantity)}. Change it under "Prints per session" below.` : undefined}
              />
            </div>
            <div className="toggle-list">
              <Toggle label="Passport stamp" description={settings.data.kiosk.passportStamp ? 'Puts the "ARRIVED" stamp on prints. Guests can remove it.' : 'Turned off for the whole booth in Settings → Kiosk, so it does not print here either.'} checked={form.booth.passportStamp} onChange={(v) => updateBooth({ passportStamp: v })} disabled={!settings.data.kiosk.passportStamp} />
              <Toggle label="Use public templates when this event has no designs" description="When off, guests see only the designs you chose for this event" checked={form.booth.publicTemplates} onChange={(v) => updateBooth({ publicTemplates: v })} />
            </div>
          </div>
        </Card>

        <Card title="Photo session rules" subtitle="Copied from Tourist Mode when the event was created. Change them for this event only.">
          <SessionConfigEditor value={form.sessionConfig} onChange={(v) => update({ sessionConfig: v })} errors={errors} photosByLayout={form.booth.photoCount === 'layout'} />
        </Card>

        <div className="grid-2">
          <Card title="QR photo delivery" subtitle="Needs the booth connected in QR and Photo Delivery">
            <DeliveryEditor value={form.qrDelivery} onChange={(v) => update({ qrDelivery: v })} errors={errors} prefix="qrDelivery" />
          </Card>
          <Card title="Photo retention" subtitle="How long this event’s photos are kept">
            <RetentionEditor value={form.retention} onChange={(v) => update({ retention: v })} errors={errors} prefix="retention" />
          </Card>
        </div>

        <Card
          title="Operating schedule"
          subtitle="Booth hours for this event, in Philippine time"
          actions={
            !readOnly && (
              <Button size="sm" icon="plus" onClick={() => update({ schedule: [...form.schedule, { date: form.eventDate, opensAt: '16:00', closesAt: '22:00' }] })}>
                Add time slot
              </Button>
            )
          }
        >
          {form.schedule.length === 0 ? (
            <p className="page-sub">No schedule set. The booth can run this event whenever you put it live.</p>
          ) : (
            <div className="stack">
              {form.schedule.map((s, i) => (
                <div className="schedule-row" key={i}>
                  <TextField label="Date" type="date" value={s.date} onChange={(e) => setSlot(i, { date: e.target.value })} error={errors[`schedule.${i}.date`]} />
                  <TextField label="Opens" type="time" value={s.opensAt} onChange={(e) => setSlot(i, { opensAt: e.target.value })} error={errors[`schedule.${i}.opensAt`]} />
                  <TextField label="Closes" type="time" value={s.closesAt} onChange={(e) => setSlot(i, { closesAt: e.target.value })} error={errors[`schedule.${i}.closesAt`]} />
                  {!readOnly && (
                    <Button variant="ghost" icon="x" aria-label="Remove time slot" onClick={() => update({ schedule: form.schedule.filter((_, j) => j !== i) })} />
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        {isNew ? (
          <Card title="Print designs" subtitle="What guests of this event choose from">
            <p className="page-sub">Create the event first, then add its designs.</p>
          </Card>
        ) : (
          <EventDesignsCard eventId={id!} readOnly={readOnly} dirty={dirty} publicTemplates={form.booth.publicTemplates} />
        )}

        <Card title="Library templates for this event" subtitle="Optional. Also offer designs from your Template Library.">
          {isNew ? <p className="page-sub">Create the event first, then choose its templates.</p> : <EventTemplatePicker eventId={id!} readOnly={readOnly} />}
        </Card>

        {form.booth.prints === 'products' && (
          <Card title="Products for this event" subtitle="What guests can buy. With none selected, the booth offers all active products.">
            {isNew ? <p className="page-sub">Create the event first, then choose its products.</p> : <EventProductPicker eventId={id!} readOnly={readOnly} />}
          </Card>
        )}

        <Card title="Printing for this event" subtitle="Which printer prints each size during this event. Sizes left on “Same as Tourist Mode” use the Tourist Mode printer.">
          {isNew ? <p className="page-sub">Create the event first, then choose its printers.</p> : <RoutesEditor scope={id!} />}
        </Card>
      </fieldset>

      {!readOnly && (
        <div className="savebar">
          <span className="field__hint">{dirty ? 'You have unsaved changes' : isNew ? 'Not saved yet' : 'All changes saved'}</span>
          <div className="row">
            <Button onClick={() => nav('/events')}>Cancel</Button>
            <Button variant="primary" loading={saving} disabled={!dirty && !isNew} onClick={() => void save()}>
              {isNew ? 'Create event' : 'Save changes'}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function AssetPicker({ label, hint, url, onImport, onClear, disabled }: { label: string; hint: string; url?: string; onImport: () => void; onClear: () => void; disabled?: boolean }) {
  return (
    <div className="asset-picker">
      <div className="asset-picker__thumb">{url ? <img src={url} alt="" /> : <Icon name="image" size={22} />}</div>
      <div className="asset-picker__text">
        <span className="field__label">{label}</span>
        <span className="field__hint">{hint}</span>
      </div>
      <div className="row">
        <Button size="sm" icon="folder" onClick={onImport} disabled={disabled}>
          {url ? 'Replace' : 'Import'}
        </Button>
        {url && (
          <Button size="sm" variant="ghost" onClick={onClear} disabled={disabled}>
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}

function EventTemplatePicker({ eventId, readOnly }: { eventId: string; readOnly: boolean }) {
  const toast = useToast();
  const all = useApi('templates:list', { collectionId: 'all', status: 'current', search: '' });
  const chosen = useApi('events:getTemplates', { id: eventId });
  if (!all.data || !chosen.data) return <Spinner />;
  if (all.data.length === 0) {
    return (
      <p className="page-sub">
        No templates yet. <Link to="/templates">Create one in the Template Library.</Link>
      </p>
    );
  }
  const selected = new Set(chosen.data);
  const toggle = async (tid: string) => {
    const before = chosen.data!;
    const removing = selected.has(tid);
    const next = removing ? before.filter((x) => x !== tid) : [...before, tid];
    // Show the change at once; roll back if the save fails.
    chosen.setData(next);
    try {
      chosen.setData(await api('events:setTemplates', { id: eventId, templateIds: next }));
      toast(removing ? 'Template removed from event' : 'Template added to event');
    } catch (e) {
      chosen.setData(before);
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };
  return (
    <div className="pick-grid">
      {all.data.map((t) => (
        <label key={t.id} className={`pick${selected.has(t.id) ? ' is-on' : ''}`}>
          <input type="checkbox" checked={selected.has(t.id)} disabled={readOnly} onChange={() => void toggle(t.id)} />
          <span className="pick__thumb">{t.previewUrl ? <img src={t.previewUrl} alt="" /> : <Icon name="image" size={20} />}</span>
          <span className="pick__text">
            <strong>{t.name}</strong>
            <span className="field__hint">
              {t.formatName} · {t.photoSlots} photo{t.photoSlots === 1 ? '' : 's'}
            </span>
            <span className="row">
              {t.status !== 'enabled' && <Badge tone="sunset">{t.status === 'draft' ? 'Draft' : 'Disabled'}: not shown until enabled</Badge>}
              {t.visibility === 'private' && <Badge tone="coral">Private</Badge>}
            </span>
          </span>
        </label>
      ))}
    </div>
  );
}

function EventProductPicker({ eventId, readOnly }: { eventId: string; readOnly: boolean }) {
  const toast = useToast();
  const all = useApi('products:list', { includeArchived: false });
  const chosen = useApi('events:getProducts', { id: eventId });
  if (!all.data || !chosen.data) return <Spinner />;
  if (all.data.length === 0) {
    return (
      <p className="page-sub">
        No products yet. <Link to="/products">Add your products and prices.</Link>
      </p>
    );
  }
  const selected = new Set(chosen.data);
  const toggle = async (pid: string) => {
    const before = chosen.data!;
    const removing = selected.has(pid);
    const next = removing ? before.filter((x) => x !== pid) : [...before, pid];
    chosen.setData(next);
    try {
      chosen.setData(await api('events:setProducts', { id: eventId, productIds: next }));
      toast(removing ? 'Product removed from event' : 'Product added to event');
    } catch (e) {
      chosen.setData(before);
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };
  return (
    <div className="pick-grid">
      {all.data.map((p) => (
        <label key={p.id} className={`pick${selected.has(p.id) ? ' is-on' : ''}`}>
          <input type="checkbox" checked={selected.has(p.id)} disabled={readOnly} onChange={() => void toggle(p.id)} />
          <span className="pick__text">
            <strong>{p.name}</strong>
            <span className="field__hint">
              {formatPeso(p.priceCentavos)} · {p.formatName} · {p.copies} cop{p.copies === 1 ? 'y' : 'ies'}
            </span>
            {p.status !== 'active' && <Badge tone="sunset">Inactive: not shown until activated</Badge>}
          </span>
        </label>
      ))}
    </div>
  );
}

export { Badge };
