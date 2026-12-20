import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Spinner, TextField, Toggle, useToast } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { formatManilaDateTime } from '@shared/util/time';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import './customerApp.css';

/**
 * Customer app (Phase 5): which designs and sticker packs guests can use on the SiquiCrafts website before their
 * turn, and publishing them. Photos are never published; designs and stickers chosen here become public images.
 */
export function CustomerAppPage() {
  const toast = useToast();
  const st = useApi('customerApp:status');
  const cloud = useApi('cloud:status');
  const canEdit = useCan('templates.manage');
  const canSettings = useCan('settings.manage');
  const [busy, setBusy] = useState<string | null>(null);
  const [appUrl, setAppUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  useEffect(() => setAppUrl(cloud.data?.settings.appPageUrl ?? ''), [cloud.data?.settings.appPageUrl]);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok);
      void st.reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
      void st.reload();
    } finally {
      setBusy(null);
    }
  };

  const saveUrl = async () => {
    if (!cloud.data) return;
    try {
      await api('settings:update', { section: 'cloud', value: { ...cloud.data.settings, appPageUrl: appUrl.trim() } });
      setUrlError(null);
      toast('App address saved');
      void cloud.reload();
    } catch (e) {
      setUrlError(e instanceof ApiError ? (e.fields?.appPageUrl ?? e.message) : String(e));
    }
  };

  const s = st.data;
  if (!s || !cloud.data) return <Spinner />;
  const chosen = s.templates.filter((t) => t.inApp && t.eligible).length;
  return (
    <>
      <PageHeader
        title="Customer App"
        subtitle="Guests design their strip on their phone before their turn, then scan their Session Pass here."
        actions={
          canEdit && (
            <Button variant="primary" icon="cloud" loading={busy === 'publish'} disabled={!s.connected} onClick={() => void run('publish', () => api('customerApp:publish'), 'Customer app updated')}>
              Publish to the app
            </Button>
          )
        }
      />
      {!s.connected && <Alert tone="info">Connect the booth to the cloud first in QR and Photo Delivery. The app uses the same connection.</Alert>}
      {s.lastError && <Alert tone="error">Last publish failed: {s.lastError}</Alert>}
      {s.connected && s.changedSincePublish && chosen > 0 && <Alert tone="warn">You changed what is in the app. Click Publish to the app so guests see it.</Alert>}

      <Card title="App page" subtitle="The Photo Booth section of your SiquiCrafts website.">
        <div className="stack">
          <TextField
            label="App address"
            placeholder="https://siquicraft.pages.dev/booth"
            value={appUrl}
            disabled={!canSettings}
            onChange={(e) => setAppUrl(e.target.value)}
            error={urlError ?? undefined}
            hint="When this is set and the booth is connected, the welcome screen shows Scan Session Pass."
          />
          <div className="capp__row">
            {canSettings && (
              <Button onClick={() => void saveUrl()} disabled={appUrl.trim() === (cloud.data.settings.appPageUrl ?? '')}>
                Save address
              </Button>
            )}
            <span className="field__hint">{s.publishedAt ? `Last published ${formatManilaDateTime(s.publishedAt)}` : 'Not published yet'}</span>
          </div>
        </div>
      </Card>

      <Card title="Designs in the app" subtitle="Only designs that are on for Tourist Mode can be chosen. Their artwork becomes a public image on the website.">
        {s.templates.length === 0 ? (
          <p className="field__hint">No designs yet.</p>
        ) : (
          <div className="capp__list">
            {s.templates.map((t) => (
              <div key={t.id} className={`capp__item${t.eligible ? '' : ' is-off'}`}>
                <span className="capp__thumb">{t.previewUrl ? <img src={t.previewUrl} alt="" /> : null}</span>
                <span className="capp__name">
                  <strong>{t.name}</strong>
                  <span className="field__hint">{t.reason ?? t.formatName}</span>
                </span>
                {t.inApp && t.eligible && <Badge tone="palm" dot>In the app</Badge>}
                {canEdit && (
                  <Toggle
                    label={<span className="visually-hidden">Show {t.name} in the app</span>}
                    checked={t.inApp && t.eligible}
                    disabled={!t.eligible || busy !== null}
                    onChange={(v) => void run(`t-${t.id}`, () => api('customerApp:setInApp', { kind: 'template', id: t.id, inApp: v }))}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Sticker packs in the app" subtitle="The built-in island stickers are always included. Only add your own packs if you made the art or its license allows use in an app.">
        {s.stickerPacks.length === 0 ? (
          <p className="field__hint">No sticker packs yet. Add them on the Stickers page.</p>
        ) : (
          <div className="capp__list">
            {s.stickerPacks.map((p) => (
              <div key={p.id} className="capp__item">
                <span className="capp__name">
                  <strong>{p.name}</strong>
                  <span className="field__hint">
                    {p.count} sticker{p.count === 1 ? '' : 's'}
                    {!p.enabled && ' · off at the booth, so not shown in the app'}
                  </span>
                </span>
                {p.inApp && p.enabled && <Badge tone="palm" dot>In the app</Badge>}
                {canEdit && (
                  <Toggle
                    label={<span className="visually-hidden">Show {p.name} in the app</span>}
                    checked={p.inApp}
                    disabled={busy !== null}
                    onChange={(v) => void run(`p-${p.id}`, () => api('customerApp:setInApp', { kind: 'stickerPack', id: p.id, inApp: v }))}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
