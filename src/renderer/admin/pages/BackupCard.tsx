import { useState } from 'react';
import type { BackupOptions, BackupPreview } from '@shared/schemas/backup';
import { formatManilaDateTime } from '@shared/util/time';
import { Alert, Button, Card, Modal, Spinner, Toggle, useToast } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Copy of the booth's data on a USB drive or folder, and bringing it back. */
export function BackupCard() {
  const toast = useToast();
  const status = useApi('backup:status', undefined, { pollMs: 5000 });
  const [busy, setBusy] = useState<'folder' | 'run' | 'inspect' | 'restore' | null>(null);
  const [found, setFound] = useState<BackupPreview | null>(null);
  const b = status.data;

  const act = async (what: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
      void status.reload();
    }
  };
  const setOptions = (patch: Partial<BackupOptions>) =>
    b && void act('folder', async () => status.setData(await api('backup:setOptions', { automatic: b.automatic, includePhotos: b.includePhotos, ...patch })));

  return (
    <Card title="Backup" subtitle="Keeps a copy of your events, designs, prices, settings and sales, in case this Mac is lost or stops working">
      {!b ? (
        <Spinner />
      ) : (
        <div className="stack">
          {!b.folder && <Alert tone="warn">No backup yet. Plug in a USB drive and choose it here.</Alert>}
          {b.folder && !b.reachable && <Alert tone="warn">The backup drive is not connected. The booth keeps working and backs up when the drive is back.</Alert>}
          {b.reachable && b.sameDisk && <Alert tone="warn">This folder is on this Mac's own disk, so it is lost if the Mac is lost. A USB drive is safer.</Alert>}
          {b.lastError && b.reachable && <Alert tone="error">{b.lastError}</Alert>}
          {b.folder && (
            <dl className="kv">
              <div>
                <dt>Saved to</dt>
                <dd className="mono">{b.folder}</dd>
              </div>
              <div>
                <dt>Last backup</dt>
                <dd>{b.lastBackupAt ? formatManilaDateTime(b.lastBackupAt) : 'None yet'}</dd>
              </div>
            </dl>
          )}
          <div className="row">
            {b.folder && (
              <Button variant="primary" icon="download" loading={b.running || busy === 'run'} disabled={!b.reachable || !!busy} onClick={() => void act('run', async () => {
                status.setData(await api('backup:run'));
                toast('Backup finished');
              })}>
                Back up now
              </Button>
            )}
            <Button variant={b.folder ? 'secondary' : 'primary'} icon="folder" disabled={!!busy || b.running} onClick={() => void act('folder', async () => {
              const s = await api('backup:chooseFolder');
              if (s) status.setData(s);
            })}>
              {b.folder ? 'Change drive or folder' : 'Choose drive or folder'}
            </Button>
          </div>
          {b.folder && (
            <div className="toggle-list">
              <Toggle label="Back up every day" description="Once a day while the drive is connected. It runs in the background." checked={b.automatic} disabled={!!busy} onChange={(v) => setOptions({ automatic: v })} />
              <Toggle
                label="Include guest photos"
                description="Only turn this on for a drive protected with a password. Photos deleted on the booth leave the drive at the next backup. Turning this off removes the photos from the drive at the next backup."
                checked={b.includePhotos}
                disabled={!!busy}
                onChange={(v) => setOptions({ includePhotos: v })}
              />
            </div>
          )}
          <div className="row">
            <Button variant="ghost" icon="restore" loading={busy === 'inspect'} disabled={!!busy || b.running} onClick={() => void act('inspect', async () => setFound(await api('backup:inspect')))}>
              Restore from a backup
            </Button>
          </div>
        </div>
      )}
      {found && (
        <Modal
          title="Restore this backup?"
          onClose={() => busy !== 'restore' && setFound(null)}
          actions={
            <>
              <Button variant="ghost" disabled={busy === 'restore'} onClick={() => setFound(null)}>
                Cancel
              </Button>
              <Button variant="danger" loading={busy === 'restore'} onClick={() => void act('restore', async () => void (await api('backup:restore', { token: found.token })))}>
                Restore and restart
              </Button>
            </>
          }
        >
          <div className="stack">
            <p>
              <strong>{found.boothName}</strong>, saved {formatManilaDateTime(found.createdAt)}: {count(found.events, 'event')}, {count(found.templates, 'design')} and {count(found.completedSessions, 'finished session')}
              {found.hasPhotos ? ', with guest photos.' : ', without guest photos.'}
            </p>
            <p>This replaces what is on the booth now. Anything added after that date will no longer show. The current data is kept in a “before-restore” folder inside the data folder. Delete that folder once you no longer need it.</p>
            {!found.sameBooth && <p>This backup comes from another booth or an earlier Mac. After restoring, sign in with the account from that booth and connect photo delivery again.</p>}
          </div>
        </Modal>
      )}
    </Card>
  );
}
