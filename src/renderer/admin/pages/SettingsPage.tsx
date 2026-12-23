import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import type { SettingsMap, SettingsSection } from '@shared/schemas/settings';
import { ADMIN_ROLES, type AdminRole } from '@shared/schemas/auth';
import { PHOTO_FILTERS, PHOTO_FILTER_LABEL, type PhotoFilter } from '@shared/schemas/template';
import { formatManilaDateTime } from '@shared/util/time';
import {
  Alert,
  Badge,
  Button,
  Card,
  ColorField,
  Field,
  NumberField,
  SelectField,
  Spinner,
  Tabs,
  TextAreaField,
  TextField,
  Toggle,
  useToast
} from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { allVoices, pickVoice, say, stopTalking, usableVoices } from '../../lib/voice';
import { useAuth, useCan } from '../auth';
import { PageHeader } from '../AdminLayout';
import { BackupCard } from './BackupCard';
import { DeliveryEditor, RetentionEditor, SessionConfigEditor } from './SessionConfigEditor';
import { WelcomePreview } from '../../kiosk/WelcomeScreen';

type Tab = 'business' | 'tourist' | 'kiosk' | 'delivery' | 'hardware' | 'storage' | 'region' | 'access';
const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'business', label: 'Business and booth' },
  { value: 'tourist', label: 'Tourist Mode' },
  { value: 'kiosk', label: 'Kiosk' },
  { value: 'delivery', label: 'Delivery and retention' },
  { value: 'hardware', label: 'Camera and printer' },
  { value: 'storage', label: 'Storage and sync' },
  { value: 'region', label: 'Language and region' },
  { value: 'access', label: 'Administrator access' }
];

/** Local edit buffer for one or more settings sections with a single Save button. */
function useSection<K extends SettingsSection>(all: SettingsMap | null, sections: K[]) {
  const toast = useToast();
  const [draft, setDraft] = useState<Pick<SettingsMap, K> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (all && !dirty) setDraft(Object.fromEntries(sections.map((s) => [s, all[s]])) as Pick<SettingsMap, K>);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all]);
  const set = <S extends K>(s: S, v: SettingsMap[S]) => {
    setDraft((d) => (d ? { ...d, [s]: v } : d));
    setDirty(true);
  };
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setErrors({});
    try {
      for (const s of sections) await api('settings:update', { section: s, value: draft[s] });
      setDirty(false);
      toast('Settings saved');
    } catch (e) {
      if (e instanceof ApiError) {
        setErrors(e.fields);
        toast(e.message, 'error');
      }
    } finally {
      setSaving(false);
    }
  };
  return { draft, set, save, saving, dirty, errors };
}

function SaveRow({ s, disabled }: { s: { save: () => Promise<void>; saving: boolean; dirty: boolean }; disabled?: boolean }) {
  return (
    <div className="savebar savebar--inline">
      <span className="field__hint">{s.dirty ? 'Unsaved changes' : 'Saved'}</span>
      <Button variant="primary" loading={s.saving} disabled={!s.dirty || disabled} onClick={() => void s.save()}>
        Save changes
      </Button>
    </div>
  );
}

export function SettingsPage() {
  const [query] = useSearchParams();
  const [tab, setTab] = useState<Tab>(TABS.find((t) => t.value === query.get('tab'))?.value ?? 'business');
  const all = useApi('settings:getAll');
  const canEdit = useCan('settings.manage');
  if (all.error) return <Alert tone="error">{all.error.message}</Alert>;
  if (!all.data) return <Spinner />;
  return (
    <>
      <PageHeader title="Settings" subtitle="Everything that controls this booth. Saved on this computer." />
      {!canEdit && <Alert tone="info">Only the owner can change settings. You can view them.</Alert>}
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      <fieldset className="editor settings-body" disabled={!canEdit && tab !== 'access'}>
        {tab === 'business' && <BusinessTab all={all.data} />}
        {tab === 'tourist' && <TouristTab all={all.data} />}
        {tab === 'kiosk' && <KioskTab all={all.data} />}
        {tab === 'delivery' && <DeliveryTab all={all.data} />}
        {tab === 'hardware' && <HardwareTab />}
        {tab === 'storage' && <StorageTab all={all.data} />}
        {tab === 'region' && <RegionTab />}
        {tab === 'access' && <AccessTab />}
      </fieldset>
    </>
  );
}

function BusinessTab({ all }: { all: SettingsMap }) {
  const s = useSection(all, ['business', 'booth']);
  if (!s.draft) return null;
  const b = s.draft.business;
  const booth = s.draft.booth;
  return (
    <>
      <Card title="Business branding">
        <div className="form-grid">
          <TextField label="Business name" value={b.businessName} onChange={(e) => s.set('business', { ...b, businessName: e.target.value })} error={s.errors.businessName} />
          <TextField label="Tagline" value={b.tagline} onChange={(e) => s.set('business', { ...b, tagline: e.target.value })} error={s.errors.tagline} />
          <TextField label="Contact email" type="email" value={b.contactEmail} onChange={(e) => s.set('business', { ...b, contactEmail: e.target.value })} error={s.errors.contactEmail} />
          <TextField label="Contact phone" value={b.contactPhone} onChange={(e) => s.set('business', { ...b, contactPhone: e.target.value })} error={s.errors.contactPhone} />
          <TextField className="span-2" label="Facebook page" value={b.facebookPage} onChange={(e) => s.set('business', { ...b, facebookPage: e.target.value })} error={s.errors.facebookPage} />
        </div>
      </Card>
      <Card title="This booth">
        <div className="form-grid form-grid--3">
          <TextField label="Booth name" value={booth.boothName} onChange={(e) => s.set('booth', { ...booth, boothName: e.target.value })} error={s.errors.boothName} />
          <TextField label="Location" value={booth.locationName} onChange={(e) => s.set('booth', { ...booth, locationName: e.target.value })} placeholder="e.g. Paliton Beach kiosk" />
          <TextField label="Municipality" value={booth.municipality} onChange={(e) => s.set('booth', { ...booth, municipality: e.target.value })} placeholder="e.g. San Juan" />
        </div>
      </Card>
      <SaveRow s={s} />
    </>
  );
}

function TouristTab({ all }: { all: SettingsMap }) {
  const s = useSection(all, ['touristMode']);
  if (!s.draft) return null;
  const t = s.draft.touristMode;
  const set = (patch: Partial<typeof t>) => s.set('touristMode', { ...t, ...patch });
  return (
    <>
      <Card title="Tourist Mode welcome screen" subtitle="The everyday booth experience in Siquijor">
        <div className="branding">
          <div className="stack">
            <TextField label="Welcome title" value={t.welcomeTitle} onChange={(e) => set({ welcomeTitle: e.target.value })} error={s.errors.welcomeTitle} />
            <TextAreaField label="Welcome message" value={t.welcomeMessage} onChange={(e) => set({ welcomeMessage: e.target.value })} error={s.errors.welcomeMessage} />
            <div className="form-grid">
              <ColorField label="Main color" value={t.primaryColor} onValue={(v) => set({ primaryColor: v })} error={s.errors.primaryColor} />
              <ColorField label="Accent color" value={t.accentColor} onValue={(v) => set({ accentColor: v })} error={s.errors.accentColor} />
            </div>
          </div>
          <div className="preview-frame">
            <span className="eyebrow">Live preview</span>
            <WelcomePreview
              config={{ mode: 'tourist', eventName: null, welcomeTitle: t.welcomeTitle, welcomeMessage: t.welcomeMessage, primaryColor: t.primaryColor, accentColor: t.accentColor, welcomeArtworkUrl: null, logoUrl: null }}
            />
          </div>
        </div>
      </Card>
      <Card title="Tourist Mode session rules" subtitle="New events copy these as their starting point">
        <SessionConfigEditor value={t.sessionConfig} onChange={(v) => set({ sessionConfig: v })} errors={s.errors} />
      </Card>
      <SaveRow s={s} />
    </>
  );
}

function VoiceCard({ on, name, set }: { on: boolean; name: string; set: (p: { voice?: boolean; voiceName?: string }) => void }) {
  // The computer's voices can load a moment after the page.
  const [voices, setVoices] = useState(allVoices);
  useEffect(() => {
    const s = window.speechSynthesis;
    const load = () => setVoices(allVoices());
    load();
    s?.addEventListener('voiceschanged', load);
    return () => {
      s?.removeEventListener('voiceschanged', load);
      stopTalking();
    };
  }, []);
  const usable = usableVoices(voices);
  const auto = pickVoice(voices, '');
  const missing = name && !usable.some((v) => v.name === name);
  return (
    <Card title="Booth voice" subtitle="This computer's own voice talks to guests during the photos. Free, and works without internet.">
      <div className="stack">
        <div className="toggle-list">
          <Toggle label="Speak during the photos" description="“Ready? 3, 2, 1, smile!” and a short line after each photo. Guests can still turn the sound off on the welcome screen." checked={on} onChange={(v) => set({ voice: v })} />
        </div>
        {on && !auto && <Alert tone="warn">No English voice was found on this computer, so the booth beeps instead.</Alert>}
        {on && auto && (
          <div className="voice-row">
            <SelectField
              label="Voice"
              value={missing ? '' : name}
              onChange={(e) => set({ voiceName: e.target.value })}
              options={[{ value: '', label: `Automatic (${auto.name})` }, ...usable.map((v) => ({ value: v.name, label: `${v.name} (${v.lang})` }))]}
            />
            <Button variant="secondary" onClick={() => say('Ready? 3, 2, 1, smile!', name)}>
              Listen
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function KioskTab({ all }: { all: SettingsMap }) {
  const s = useSection(all, ['kiosk']);
  const toast = useToast();
  const [pin, setPin] = useState({ currentPassword: '', newPin: '' });
  const [pinErr, setPinErr] = useState<Record<string, string>>({});
  if (!s.draft) return null;
  const k = s.draft.kiosk;
  const set = (patch: Partial<typeof k>) => s.set('kiosk', { ...k, ...patch });
  return (
    <>
      <Card title="Customer screen behavior">
        <div className="stack">
          <div className="form-grid form-grid--3">
            <NumberField label="Ask “Are you still there?” after no touch" value={k.inactivityTimeoutSeconds} onValue={(n) => set({ inactivityTimeoutSeconds: n })} min={15} max={600} suffix="seconds" error={s.errors.inactivityTimeoutSeconds} />
            <NumberField label="Thank-you screen time" value={k.thankYouSeconds} onValue={(n) => set({ thankYouSeconds: n })} min={3} max={60} suffix="seconds" error={s.errors.thankYouSeconds} />
          </div>
          <div className="toggle-list">
            <Toggle label="Pay before the photos" description="The camera opens only after the guest pays with credits, or staff confirm cash or GCash with the booth PIN. Only for sessions with a price." checked={k.payFirst} onChange={(v) => set({ payFirst: v })} />
            <Toggle label="Lock the booth window" description="Full kiosk lock so customers cannot reach other apps. Applies the next time the booth opens, and only in the installed app. When started from Terminal the booth is fullscreen but Cmd+Tab still works." checked={k.lockKioskWindow} onChange={(v) => set({ lockKioskWindow: v })} />
            <Toggle label="Open the booth app when this Mac starts" description="Only in the installed app (see Storage for how this booth is running). Leave off if this Mac is also used for other work." checked={k.openAtLogin} onChange={(v) => set({ openAtLogin: v })} />
            <Toggle label="Show privacy notice on the welcome screen" checked={k.showConsentNotice} onChange={(v) => set({ showConsentNotice: v })} />
          </div>
          <TextAreaField label="Privacy notice" value={k.consentNotice} onChange={(e) => set({ consentNotice: e.target.value })} error={s.errors.consentNotice} disabled={!k.showConsentNotice} hint="Keep it short and plain. Shown in small print on the welcome screen." />
        </div>
      </Card>
      <VoiceCard on={k.voice} name={k.voiceName} set={set} />
      <Card title="Photo filters" subtitle="Looks guests can choose after taking their photos. Offered for every design. Original photos are never changed.">
        <div className="stack">
          <div className="checks">
            {PHOTO_FILTERS.map((f) => (
              <label key={f} className="check">
                <input
                  type="checkbox"
                  checked={k.photoFilters.includes(f)}
                  onChange={(e) => {
                    const next = e.target.checked ? PHOTO_FILTERS.filter((x) => x === f || k.photoFilters.includes(x)) : k.photoFilters.filter((x) => x !== f);
                    if (next.length === 0) return;
                    set({ photoFilters: next, defaultPhotoFilter: next.includes(k.defaultPhotoFilter) ? k.defaultPhotoFilter : next[0]! });
                  }}
                />
                {PHOTO_FILTER_LABEL[f]}
              </label>
            ))}
          </div>
          <SelectField label="Starts with" value={k.defaultPhotoFilter} onChange={(e) => set({ defaultPhotoFilter: e.target.value as PhotoFilter })} options={k.photoFilters.map((f) => ({ value: f, label: PHOTO_FILTER_LABEL[f] }))} />
        </div>
      </Card>
      <Card title="Island stickers and passport stamp" subtitle="Guests decorate their print on the Make it yours screen. All sticker art is original SiquiCrafts artwork.">
        <div className="stack">
          <div className="toggle-list">
            <Toggle label="Island stickers" description="12 stickers (hibiscus, palm tree, sea turtle, fireflies and more). Guests can add, move, resize, turn and remove them." checked={k.stickersEnabled} onChange={(v) => set({ stickersEnabled: v })} />
            <Toggle label="Passport stamp" description="A blue entry stamp with the place and today's date, added to every print. Guests can move or remove it." checked={k.passportStamp} onChange={(v) => set({ passportStamp: v })} />
            <Toggle label="Moving clip (GIF)" description="After the photos, the booth records a 2-second boomerang clip. Guests get it with their photo through the QR code. Digital only, so it uses no paper. Needs Photo Delivery connected. Each clip uses about 1 to 2 MB of online photo storage until the link expires." checked={k.movingClip} onChange={(v) => set({ movingClip: v })} />
          </div>
          <TextField label="Stamp place" value={k.stampPlace} onChange={(e) => set({ stampPlace: e.target.value })} error={s.errors.stampPlace} disabled={!k.passportStamp} hint="Used in Tourist Mode. During an event, the stamp shows the event name instead." />
        </div>
      </Card>
      <SaveRow s={s} />
      <Card title="Kiosk exit PIN" subtitle="Staff tap the top-left corner of the booth screen 5 times (or press Ctrl+Shift+E, Cmd+Shift+E on a Mac), then enter this PIN">
        <form
          className="form-grid form-grid--3"
          onSubmit={async (e) => {
            e.preventDefault();
            setPinErr({});
            try {
              await api('auth:changeKioskPin', pin);
              setPin({ currentPassword: '', newPin: '' });
              toast('Kiosk exit PIN changed');
            } catch (err) {
              if (err instanceof ApiError) {
                setPinErr(err.fields);
                toast(err.message, 'error');
              }
            }
          }}
        >
          <TextField label="Your password" type="password" value={pin.currentPassword} onChange={(e) => setPin({ ...pin, currentPassword: e.target.value })} error={pinErr.currentPassword} autoComplete="current-password" />
          <TextField label="New PIN" type="password" inputMode="numeric" value={pin.newPin} onChange={(e) => setPin({ ...pin, newPin: e.target.value.replace(/\D/g, '').slice(0, 8) })} error={pinErr.newPin} hint="4 to 8 digits" />
          <Field label={"\u00a0"}>
            <Button type="submit" disabled={!pin.currentPassword || pin.newPin.length < 4}>
              Change PIN
            </Button>
          </Field>
        </form>
      </Card>
    </>
  );
}

function DeliveryTab({ all }: { all: SettingsMap }) {
  const s = useSection(all, ['delivery', 'retention']);
  if (!s.draft) return null;
  return (
    <>
      <Alert tone="info">These are the defaults for Tourist Mode and for new events. The cloud connection and download page are set up in QR and Photo Delivery.</Alert>
      <Card title="QR photo delivery">
        <DeliveryEditor value={s.draft.delivery} onChange={(v) => s.set('delivery', v)} errors={s.errors} prefix="" />
      </Card>
      <Card title="Photo retention" subtitle="Customer photos are private by default and deleted after these periods">
        <RetentionEditor value={s.draft.retention} onChange={(v) => s.set('retention', v)} errors={s.errors} prefix="" />
      </Card>
      <SaveRow s={s} />
    </>
  );
}

function HardwareTab() {
  return (
    <Card title="Camera and printer">
      <div className="stack">
        <Alert tone="info">
          The webcam and the booth screen are set up on the <Link to="/devices">Devices</Link> page. Printers are set up in <Link to="/print">Print Manager</Link>. Professional cameras are
          only listed as supported after testing with the real model.
        </Alert>
      </div>
    </Card>
  );
}

function StorageTab({ all }: { all: SettingsMap }) {
  const info = useApi('system:info');
  const toast = useToast();
  return (
    <>
      <Card title="Storage on this computer">
        {info.data ? (
          <dl className="kv">
            <div>
              <dt>Data folder</dt>
              <dd className="mono">{info.data.dataDirectory}</dd>
            </div>
            <div>
              <dt>Database version</dt>
              <dd>{info.data.schemaVersion}</dd>
            </div>
            <div>
              <dt>Booth id</dt>
              <dd className="mono">{info.data.boothId}</dd>
            </div>
            <div>
              <dt>App version</dt>
              <dd>
                {info.data.appVersion} ({info.data.build}) · Electron {info.data.electron} · {info.data.platform}
              </dd>
            </div>
            <div>
              <dt>Running as</dt>
              <dd>
                {info.data.installed
                  ? 'Installed app. Kiosk lock and "Open when this Mac starts" work.'
                  : 'Started from Terminal. Kiosk lock is off. Double-click "Install or Update Booth" in the booth folder to install the app.'}
              </dd>
            </div>
          </dl>
        ) : (
          <Spinner />
        )}
        <div className="row" style={{ marginTop: 16 }}>
          <Button
            icon="folder"
            onClick={() =>
              void api('system:openDataFolder').catch((e) => toast(e instanceof ApiError ? e.message : String(e), 'error'))
            }
          >
            Open data folder
          </Button>
        </div>
      </Card>
      <BackupCard />
      <Card title="Cloud synchronization">
        <div className="stack">
          <p className="page-sub">
            The booth works fully offline. QR photo delivery is the only thing that goes online so far: see <Link to="/delivery">QR and Photo Delivery</Link>.
            Syncing events, settings and sales to the cloud comes with the customer app (Phase 5).
          </p>
        </div>
      </Card>
    </>
  );
}

function RegionTab() {
  return (
    <Card title="Language and region">
      <dl className="kv">
        <div>
          <dt>Language</dt>
          <dd>English (more languages can be added later)</dd>
        </div>
        <div>
          <dt>Time zone</dt>
          <dd>Asia/Manila (Philippine time, UTC+8)</dd>
        </div>
        <div>
          <dt>Currency</dt>
          <dd>Philippine peso (₱, PHP)</dd>
        </div>
      </dl>
    </Card>
  );
}

const ROLE_HELP: Record<AdminRole, string> = {
  owner: 'Everything, including settings and accounts',
  manager: 'Events, modes and the booth. No settings or accounts.',
  operator: 'Launch the booth and view status only'
};

function AccessTab() {
  const { user } = useAuth();
  const canManageUsers = useCan('users.manage');
  const toast = useToast();
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [pwErr, setPwErr] = useState<Record<string, string>>({});
  return (
    <>
      <Card title="Your password" subtitle={`Signed in as ${user.displayName} (${user.username})`}>
        <form
          className="form-grid form-grid--3"
          onSubmit={async (e) => {
            e.preventDefault();
            setPwErr({});
            try {
              await api('auth:changePassword', pw);
              setPw({ currentPassword: '', newPassword: '' });
              toast('Password changed');
            } catch (err) {
              if (err instanceof ApiError) {
                setPwErr(err.fields);
                toast(err.message, 'error');
              }
            }
          }}
        >
          <TextField label="Current password" type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} error={pwErr.currentPassword} autoComplete="current-password" />
          <TextField label="New password" type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} error={pwErr.newPassword} hint="At least 10 characters" autoComplete="new-password" />
          <Field label={"\u00a0"}>
            <Button type="submit" disabled={!pw.currentPassword || pw.newPassword.length < 10}>
              Change password
            </Button>
          </Field>
        </form>
      </Card>
      {canManageUsers && <UsersCard />}
    </>
  );
}

function UsersCard() {
  const users = useApi('users:list');
  const { user: me } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ displayName: '', username: '', password: '', role: 'manager' as AdminRole });
  const [err, setErr] = useState<Record<string, string>>({});
  return (
    <Card title="Staff accounts" subtitle="Each person should have their own account">
      {users.data ? (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Last sign in</th>
              <th className="t-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {users.data.map((u) => (
              <tr key={u.id}>
                <td>
                  <strong>{u.displayName}</strong>
                  <div className="field__hint">{u.username}</div>
                </td>
                <td>
                  <Badge tone={u.role === 'owner' ? 'teal' : u.role === 'manager' ? 'ocean' : 'neutral'}>{u.role}</Badge>
                </td>
                <td>{formatManilaDateTime(u.lastLoginAt)}</td>
                <td className="t-right">
                  {u.id === me.id ? (
                    <Badge tone="palm">You</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant={u.active ? 'ghost' : 'secondary'}
                      onClick={async () => {
                        try {
                          await api('users:setActive', { id: u.id, active: !u.active });
                          await users.reload();
                        } catch (e) {
                          toast(e instanceof ApiError ? e.message : String(e), 'error');
                        }
                      }}
                    >
                      {u.active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Spinner />
      )}
      <form
        className="add-user"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr({});
          try {
            await api('users:create', f);
            setF({ displayName: '', username: '', password: '', role: 'manager' });
            await users.reload();
            toast('Account created');
          } catch (e2) {
            if (e2 instanceof ApiError) {
              setErr(e2.fields);
              toast(e2.message, 'error');
            }
          }
        }}
      >
        <h3 className="card__title">Add a staff account</h3>
        <div className="form-grid">
          <TextField label="Name" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} error={err.displayName} />
          <TextField label="Username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} error={err.username} />
          <TextField label="Temporary password" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={err.password} hint="At least 10 characters" autoComplete="new-password" />
          <SelectField
            label="Role"
            value={f.role}
            onChange={(e) => setF({ ...f, role: e.target.value as AdminRole })}
            options={ADMIN_ROLES.map((r) => ({ value: r, label: `${r[0]!.toUpperCase()}${r.slice(1)}: ${ROLE_HELP[r]}` }))}
          />
        </div>
        <div className="row">
          <Button type="submit" variant="primary" icon="plus" disabled={!f.displayName || !f.username || f.password.length < 10}>
            Add account
          </Button>
        </div>
      </form>
    </Card>
  );
}
