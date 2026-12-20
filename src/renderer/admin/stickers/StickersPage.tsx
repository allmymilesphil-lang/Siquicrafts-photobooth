import { useState } from 'react';
import { MAX_STICKERS_PER_PACK, type StickerPack } from '@shared/schemas/stickerPacks';
import { STICKERS, stickerDataUrl } from '@shared/stickers';
import { Alert, Badge, Button, Card, EmptyState, Modal, Spinner, TextField, Toggle, useToast } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import './stickers.css';

/** Sticker packs guests can use on the "Make it yours" screen, next to the built-in island stickers. */
export function StickersPage() {
  const toast = useToast();
  const list = useApi('stickers:list');
  const canEdit = useCan('templates.manage');
  const [naming, setNaming] = useState<StickerPack | 'new' | null>(null);
  const [deleting, setDeleting] = useState<StickerPack | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok);
      void list.reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const addFiles = (p: StickerPack) =>
    run(`add-${p.id}`, async () => {
      const r = await api('stickers:importFiles', { id: p.id });
      if (!r) return;
      if (r.added) toast(`${r.added} sticker${r.added === 1 ? '' : 's'} added to ${p.name}`);
      for (const s of r.skipped.slice(0, 5)) toast(`${s.file}: ${s.reason}`, 'error');
      if (r.skipped.length > 5) toast(`${r.skipped.length - 5} more files were skipped`, 'error');
    });

  const packs = list.data ?? [];
  return (
    <>
      <PageHeader
        title="Stickers"
        subtitle="Stickers guests can put on their print. Upload your own packs next to the built-in island stickers."
        actions={
          canEdit && (
            <Button variant="primary" icon="plus" onClick={() => setNaming('new')}>
              New sticker pack
            </Button>
          )
        }
      />
      <Alert tone="info">
        Use PNG files with a transparent background (for example from Canva: Download → PNG → Transparent background). Only upload artwork you made or have a
        commercial license to print. Stickers can be turned on or off for the whole booth in Settings → Kiosk.
      </Alert>

      {!list.data ? (
        <Spinner />
      ) : (
        <>
          {packs.length === 0 && (
            <EmptyState
              icon="image"
              title="No sticker packs yet"
              action={
                canEdit && (
                  <Button variant="primary" icon="plus" onClick={() => setNaming('new')}>
                    New sticker pack
                  </Button>
                )
              }
            >
              Make a pack, for example "Wedding" or "Birthday", then add your PNG stickers to it.
            </EmptyState>
          )}
          {packs.map((p) => (
            <Card
              key={p.id}
              title={
                <span className="spack__title">
                  {p.name} {p.enabled ? <Badge tone="palm" dot>On</Badge> : <Badge>Off</Badge>}
                </span>
              }
              subtitle={`${p.stickers.length} of ${MAX_STICKERS_PER_PACK} stickers`}
              actions={
                canEdit && (
                  <div className="spack__actions">
                    <Button icon="plus" loading={busy === `add-${p.id}`} onClick={() => void addFiles(p)} aria-label={`Add stickers to ${p.name}`}>
                      Add stickers
                    </Button>
                    <Button icon="edit" onClick={() => setNaming(p)} aria-label={`Rename ${p.name}`}>
                      Rename
                    </Button>
                    <Button icon="trash" variant="ghost" onClick={() => setDeleting(p)} aria-label={`Delete ${p.name}`}>
                      Delete
                    </Button>
                  </div>
                )
              }
            >
              <div className="stack">
                {canEdit && (
                  <Toggle
                    label="Show this pack to guests"
                    description={p.stickers.length === 0 ? 'Add at least one sticker first.' : undefined}
                    checked={p.enabled}
                    onChange={(v) => void run(`en-${p.id}`, () => api('stickers:setPackEnabled', { id: p.id, enabled: v }), v ? `${p.name} is on` : `${p.name} is off`)}
                  />
                )}
                {p.stickers.length === 0 ? (
                  <p className="field__hint">No stickers in this pack yet.</p>
                ) : (
                  <div className="sgrid">
                    {p.stickers.map((s) => (
                      <figure key={s.id} className="sgrid__item">
                        <img src={s.url} alt={s.name} />
                        <figcaption>{s.name}</figcaption>
                        {canEdit && (
                          <button
                            type="button"
                            className="sgrid__remove"
                            aria-label={`Remove ${s.name}`}
                            onClick={() => void run(`rm-${s.id}`, () => api('stickers:remove', { id: s.id }), `${s.name} removed`)}
                          >
                            ×
                          </button>
                        )}
                      </figure>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          ))}
          <Card title="Built-in island stickers" subtitle="Original SiquiCrafts artwork, always included when stickers are on">
            <div className="sgrid">
              {STICKERS.map((s) => (
                <figure key={s.id} className="sgrid__item">
                  <img src={stickerDataUrl(s)} alt={s.name} />
                  <figcaption>{s.name}</figcaption>
                </figure>
              ))}
            </div>
          </Card>
        </>
      )}

      {naming && (
        <PackNameModal
          pack={naming === 'new' ? null : naming}
          onClose={() => setNaming(null)}
          onSaved={() => {
            setNaming(null);
            void list.reload();
          }}
        />
      )}
      {deleting && (
        <Modal
          title={`Delete "${deleting.name}"?`}
          onClose={() => setDeleting(null)}
          actions={
            <>
              <Button onClick={() => setDeleting(null)}>Cancel</Button>
              <Button
                variant="danger"
                loading={busy === 'delete'}
                onClick={() =>
                  void run('delete', () => api('stickers:deletePack', { id: deleting.id }), 'Sticker pack deleted').then(() => setDeleting(null))
                }
              >
                Delete pack
              </Button>
            </>
          }
        >
          <p>
            The pack and its {deleting.stickers.length} sticker{deleting.stickers.length === 1 ? '' : 's'} are removed from the booth. Prints that were already made keep their
            stickers. If you only want to hide it for a while, turn it off instead.
          </p>
        </Modal>
      )}
    </>
  );
}

function PackNameModal({ pack, onClose, onSaved }: { pack: StickerPack | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(pack?.name ?? '');
  const [err, setErr] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setErr(undefined);
    try {
      await api('stickers:savePack', { id: pack?.id ?? null, input: { name } });
      toast(pack ? 'Pack renamed' : 'Sticker pack created');
      onSaved();
    } catch (e) {
      if (e instanceof ApiError) {
        setErr(e.fields.name ?? e.message);
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title={pack ? 'Rename sticker pack' : 'New sticker pack'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={saving} disabled={!name.trim()} onClick={() => void save()}>
            {pack ? 'Save' : 'Create pack'}
          </Button>
        </>
      }
    >
      <TextField label="Pack name" value={name} onChange={(e) => setName(e.target.value)} error={err} hint="Shown to guests as a tab, e.g. Wedding, Birthday, Fiesta" autoFocus />
    </Modal>
  );
}
