import { useEffect, useState } from 'react';
import type { CloudSettings, CloudStatus, DeliveryInfo, DeliveryStatus } from '@shared/schemas/delivery';
import { formatManilaDateTime } from '@shared/util/time';
import { Alert, Badge, Button, Card, EmptyState, Modal, Spinner, TextField, useToast, type Tone } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import { QrCode } from '../../components/QrCode';

export const DELIVERY_STATUS: Record<DeliveryStatus, { text: string; tone: Tone }> = {
  waiting: { text: 'Waiting to upload', tone: 'sunset' },
  uploaded: { text: 'Ready to download', tone: 'palm' },
  failed: { text: 'Upload problem', tone: 'danger' },
  revoke: { text: 'Removing online copy', tone: 'sunset' },
  revoked: { text: 'Removed', tone: 'neutral' },
  expired: { text: 'Expired', tone: 'neutral' }
};

const mb = (b: number) => `${(b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0)} MB`;

export function DeliveryPage() {
  const status = useApi('cloud:status', undefined, { pollMs: 15000 });
  const list = useApi('delivery:list', undefined, { pollMs: 15000 });
  const canManage = useCan('settings.manage');
  const [qr, setQr] = useState<DeliveryInfo | null>(null);
  const s = status.data;
  return (
    <>
      <PageHeader title="QR and Photo Delivery" subtitle="Guests scan a QR code on the thank-you screen and download their photo on their phone." />
      {!s ? (
        <Spinner />
      ) : (
        <div className="stack-lg">
          <Alert tone="info">
            Only a smaller JPEG copy of each finished print goes online, in a private storage area. Original photos stay on this Mac. Online copies are
            deleted when the link expires, or right away when you delete a session's photos here. QR codes only hold a random code, never names or
            other personal details.
          </Alert>
          <div className="grid-2">
            <ConnectionCard s={s} canManage={canManage} onStatus={status.setData} />
            <DownloadPageCard s={s} canManage={canManage} onStatus={() => void status.reload()} />
          </div>
          <Card title="Recent download links" subtitle="Newest first">
            <DeliveryTable items={list.data} onShowQr={setQr} onChange={() => void list.reload()} />
          </Card>
        </div>
      )}
      {qr && <QrModal d={qr} onClose={() => setQr(null)} />}
    </>
  );
}

function ConnectionCard({ s, canManage, onStatus }: { s: CloudStatus; canManage: boolean; onStatus: (s: CloudStatus) => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ boothName: 'SiquiCrafts Photo Booth', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const run = async (fn: () => Promise<CloudStatus>, ok: string) => {
    setBusy(true);
    try {
      onStatus(await fn());
      toast(ok);
      setForm((f) => ({ ...f, password: '' }));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const used = s.usage ? Math.min(100, Math.round((s.usage.usedBytes / s.usage.capBytes) * 100)) : 0;
  return (
    <Card
      title="Cloud connection"
      subtitle="This booth uploads to your SiquiCrafts Supabase project."
      actions={s.connected ? <Badge tone={s.lastError ? 'sunset' : 'palm'} dot>{s.lastError ? 'Connected, with a problem' : 'Connected'}</Badge> : <Badge>Not connected</Badge>}
    >
      {s.connected ? (
        <div className="stack">
          <dl className="dkv">
            <dt>Booth</dt>
            <dd>{s.boothName}</dd>
            <dt>Connected</dt>
            <dd>{formatManilaDateTime(s.connectedAt)}</dd>
            <dt>Last contact</dt>
            <dd>{formatManilaDateTime(s.lastContactAt)}</dd>
            <dt>Waiting</dt>
            <dd>
              {s.counts.waiting} waiting · {s.counts.failed} with a problem · {s.counts.uploaded} online
            </dd>
          </dl>
          {s.usage && (
            <div className="usage" aria-label="Online storage used">
              <div className="usage__bar">
                <span style={{ width: `${used}%` }} className={used >= 80 ? 'is-high' : ''} />
              </div>
              <span className="field__hint">
                {mb(s.usage.usedBytes)} of {mb(s.usage.capBytes)} booth photo storage used ({used}%) · checked {formatManilaDateTime(s.usage.checkedAt)}
              </span>
            </div>
          )}
          {s.usage && used >= 80 && <Alert tone="warn">Online photo storage is almost full. New uploads wait until older links expire.</Alert>}
          {s.lastError && <Alert tone="warn">{s.lastError}</Alert>}
          <div className="row">
            <Button size="sm" icon="restore" loading={busy} onClick={() => void run(() => api('cloud:refresh'), 'Checked the cloud')}>
              Check now
            </Button>
            {canManage &&
              (confirm ? (
                <>
                  <span className="field__hint">Disconnect? Links already given out keep working until they expire.</span>
                  <Button size="sm" variant="danger" onClick={() => void run(() => api('cloud:disconnect'), 'Booth disconnected').then(() => setConfirm(false))}>
                    Disconnect
                  </Button>
                  <Button size="sm" onClick={() => setConfirm(false)}>
                    Keep connected
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
                  Disconnect this booth
                </Button>
              ))}
          </div>
        </div>
      ) : !canManage ? (
        <p className="page-sub">Ask the owner to connect this booth.</p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api('cloud:connect', form), 'Booth connected');
          }}
        >
          <p className="page-sub">Sign in once with a SiquiCrafts owner account (the one you use in SiquiCrafts Studio). The password is not saved.</p>
          {!s.secureStorage && <Alert tone="warn">This computer cannot store the booth key securely, so it cannot connect.</Alert>}
          <TextField label="Booth name" value={form.boothName} onChange={(e) => setForm({ ...form, boothName: e.target.value })} />
          <TextField label="Owner email" type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <TextField label="Owner password" type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <div>
            <Button type="submit" variant="primary" icon="cloud" loading={busy} disabled={!s.secureStorage}>
              Connect booth
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function DownloadPageCard({ s, canManage, onStatus }: { s: CloudStatus; canManage: boolean; onStatus: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState<CloudSettings>(s.settings);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(s.settings), [s.settings]);
  const save = async () => {
    try {
      await api('settings:update', { section: 'cloud', value: draft });
      setError(null);
      toast('Download page saved');
      onStatus();
    } catch (e) {
      const msg = e instanceof ApiError ? (e.fields?.downloadPageUrl ?? e.fields?.projectUrl ?? e.message) : String(e);
      setError(msg);
    }
  };
  return (
    <Card title="Download page" subtitle="Where the QR code sends guests: the photos page on your SiquiCrafts website.">
      <div className="stack">
        <TextField
          label="Download page address"
          placeholder="https://your-site/photos.html"
          value={draft.downloadPageUrl}
          disabled={!canManage}
          onChange={(e) => setDraft({ ...draft, downloadPageUrl: e.target.value })}
          error={error ?? undefined}
          hint="The QR code adds a private code after # so it never reaches web server logs."
        />
        <details>
          <summary className="field__hint">Cloud project (advanced)</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <TextField label="Project address" value={draft.projectUrl} disabled={!canManage} onChange={(e) => setDraft({ ...draft, projectUrl: e.target.value })} />
            <TextField label="Publishable key" value={draft.publishableKey} disabled={!canManage} onChange={(e) => setDraft({ ...draft, publishableKey: e.target.value })} hint="Public key, the same one your website uses." />
          </div>
        </details>
        {!s.ready && (
          <Alert tone="info">
            {s.connected ? 'Add the download page address to start showing QR codes.' : 'QR codes appear on the thank-you screen once the booth is connected and the download page is set.'}
          </Alert>
        )}
        {s.ready && <Alert tone="success">QR codes are on. Guests see one after each session.</Alert>}
        {canManage && (
          <div>
            <Button variant="primary" onClick={() => void save()}>
              Save
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export function DeliveryTable({ items, onShowQr, onChange }: { items: DeliveryInfo[] | null; onShowQr: (d: DeliveryInfo) => void; onChange: () => void }) {
  const toast = useToast();
  const canRetry = useCan('booth.launch');
  if (!items) return <Spinner />;
  if (items.length === 0) return <EmptyState icon="qr" title="No download links yet">Links appear here after guests finish a session while QR delivery is on.</EmptyState>;
  return (
    <table className="table table--compact">
      <thead>
        <tr>
          <th>Session</th>
          <th>Created</th>
          <th>Expires</th>
          <th>Status</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {items.map((d) => (
          <tr key={d.sessionId}>
            <td>
              <strong className="mono">{d.shortCode}</strong>
            </td>
            <td>{formatManilaDateTime(d.createdAt)}</td>
            <td>{formatManilaDateTime(d.expiresAt)}</td>
            <td>
              <Badge tone={DELIVERY_STATUS[d.status].tone}>{DELIVERY_STATUS[d.status].text}</Badge>
              {d.lastError && d.status !== 'uploaded' && <div className="field__hint">{d.lastError}</div>}
            </td>
            <td>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                {(d.status === 'uploaded' || d.status === 'waiting' || d.status === 'failed') && (
                  <Button size="sm" variant="ghost" icon="qr" onClick={() => onShowQr(d)} aria-label={`Show QR for ${d.shortCode}`}>
                    QR
                  </Button>
                )}
                {canRetry && (d.status === 'failed' || d.status === 'waiting') && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="restore"
                    onClick={async () => {
                      try {
                        await api('delivery:retry', { id: d.sessionId });
                        toast('Upload will be tried again now');
                        onChange();
                      } catch (e) {
                        toast(e instanceof ApiError ? e.message : String(e), 'error');
                      }
                    }}
                  >
                    Retry
                  </Button>
                )}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function QrModal({ d, onClose }: { d: DeliveryInfo; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal
      title={`Download QR · ${d.shortCode}`}
      onClose={onClose}
      actions={
        <>
          <Button
            onClick={() => {
              void navigator.clipboard.writeText(d.url).then(() => toast('Link copied'));
            }}
          >
            Copy link
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="qr-modal">
        <QrCode value={d.url} size={260} label={`QR code for session ${d.shortCode}`} />
        <p className="field__hint">
          Let the guest scan this to download their photo. Works until {formatManilaDateTime(d.expiresAt)}.
          {d.status !== 'uploaded' && ' The photo is not online yet; it will be once the booth uploads it.'}
        </p>
      </div>
    </Modal>
  );
}
