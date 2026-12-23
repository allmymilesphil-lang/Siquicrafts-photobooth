import { useState } from 'react';
import { PRINTER_MODEL_LABEL, PRINTER_MODELS, type PerSheet, type PrintJob, type PrintProfile, type Printer, type ProfileFit } from '@shared/schemas/printing';
import { formatManilaDateTime } from '@shared/util/time';
import { Alert, Badge, Button, Card, EmptyState, Modal, SelectField, Spinner, TextField, Toggle, useToast, type Tone } from '../../design-system/components';
import { Icon } from '../../design-system/Icon';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';

const FIT_LABEL: Record<ProfileFit, string> = { exact: 'Exact size', scale: 'Scale to fit', crop: 'Crop to fill' };
export const JOB_STATUS: Record<PrintJob['status'], { text: string; tone: Tone }> = {
  pending: { text: 'Waiting', tone: 'sunset' },
  processing: { text: 'Sending', tone: 'ocean' },
  completed: { text: 'Sent to printer', tone: 'palm' },
  failed: { text: 'Failed', tone: 'danger' },
  cancelled: { text: 'Cancelled', tone: 'neutral' }
};

function useAct() {
  const toast = useToast();
  return async <T,>(fn: () => Promise<T>, ok: string): Promise<T | undefined> => {
    try {
      const r = await fn();
      toast(ok);
      return r;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
      return undefined;
    }
  };
}

export function PrintManagerPage() {
  const printers = useApi('printers:list');
  const system = useApi('printers:system');
  const jobs = useApi('print:jobs', undefined, { pollMs: 4000 });
  const canEdit = useCan('devices.manage');
  const act = useAct();
  const added = new Set((printers.data ?? []).map((p) => p.systemName));
  const notAdded = (system.data ?? []).filter((s) => !added.has(s.name));

  return (
    <>
      <PageHeader title="Print Manager" subtitle="Printers on this Mac, how each print size is printed, and the print queue." />
      <div className="stack-lg">
        <Alert tone="info">
          Printing goes through the Mac's own printer drivers. A job marked <strong>Sent to printer</strong> was accepted by macOS; check the printer for
          paper or ink problems. Each paper setup should be <strong>confirmed with a real test print</strong> before customers use it.
        </Alert>

        <Card
          title="Printers"
          subtitle="Add the Epson L8050 and Canon SELPHY CP1500 after installing them in System Settings → Printers & Scanners."
          actions={
            <Button size="sm" variant="ghost" icon="restore" onClick={() => (void system.reload(), void printers.reload())}>
              Refresh
            </Button>
          }
        >
          {!printers.data || !system.data ? (
            <Spinner />
          ) : (
            <div className="stack">
              {printers.data.length === 0 && notAdded.length === 0 && (
                <EmptyState icon="printer" title="No printers found">
                  This Mac does not list any printers yet. Install the printer in System Settings → Printers & Scanners, then press Refresh.
                </EmptyState>
              )}
              {printers.data.map((p) => (
                <PrinterCard key={p.id} p={p} canEdit={canEdit} onChange={printers.setData} />
              ))}
              {notAdded.length > 0 && (
                <div className="sys-printers">
                  <h3 className="side-title">On this Mac, not added yet</h3>
                  {notAdded.map((s) => (
                    <div key={s.name} className="sys-printer">
                      <Icon name="printer" size={20} />
                      <span>
                        <strong>{s.displayName}</strong>
                        <span className="field__hint">{s.description || s.name}</span>
                      </span>
                      {canEdit && (
                        <Button
                          size="sm"
                          icon="plus"
                          aria-label={`Add ${s.displayName}`}
                          onClick={async () => {
                            const r = await act(() => api('printers:add', { systemName: s.name }), 'Printer added');
                            if (r) printers.setData(r);
                          }}
                        >
                          Add
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>

        <Card title="Tourist Mode printers" subtitle="Which printer prints each size outside events. Events can choose their own in the event editor.">
          <RoutesEditor scope="tourist" />
        </Card>

        <Card title="Print queue" subtitle="Newest first">
          <JobsTable jobs={jobs.data} onChange={() => void jobs.reload()} />
        </Card>
      </div>
    </>
  );
}

function PrinterCard({ p, canEdit, onChange }: { p: Printer; canEdit: boolean; onChange: (p: Printer[]) => void }) {
  const act = useAct();
  const [editing, setEditing] = useState<PrintProfile | 'new' | null>(null);
  const formats = useApi('formats:list');
  const run = async (fn: () => Promise<Printer[]>, ok: string) => {
    const r = await act(fn, ok);
    if (r) onChange(r);
  };
  return (
    <div className="printer">
      <div className="printer__head">
        <Icon name="printer" size={24} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong>{p.displayName}</strong>
          <div className="field__hint">
            {PRINTER_MODEL_LABEL[p.model]} · {p.systemName}
          </div>
        </div>
        {p.connected ? <Badge tone="palm" dot>Connected</Badge> : <Badge tone="danger" dot>Not found on this Mac</Badge>}
        {canEdit && (
          <>
            <SelectField
              label="Model"
              className="printer__model"
              value={p.model}
              onChange={(e) => void run(() => api('printers:update', { id: p.id, displayName: p.displayName, model: e.target.value as Printer['model'], enabled: p.enabled }), 'Printer saved')}
              options={PRINTER_MODELS.map((m) => ({ value: m, label: PRINTER_MODEL_LABEL[m] }))}
            />
            <Toggle label="In use" checked={p.enabled} onChange={(v) => void run(() => api('printers:update', { id: p.id, displayName: p.displayName, model: p.model, enabled: v }), v ? 'Printer turned on' : 'Printer turned off')} />
            <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove ${p.displayName}`} onClick={() => void run(() => api('printers:remove', { id: p.id }), 'Printer removed')} />
          </>
        )}
      </div>
      <table className="table table--compact">
        <thead>
          <tr>
            <th>Print size</th>
            <th>Paper</th>
            <th>Per sheet</th>
            <th>Fit</th>
            <th>Test print</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {p.profiles.length === 0 && (
            <tr>
              <td colSpan={6} className="field__hint">
                No paper setups yet. Add one for each print size this printer should print.
              </td>
            </tr>
          )}
          {p.profiles.map((pr) => (
            <tr key={pr.id}>
              <td>
                <strong>{pr.formatName}</strong>
              </td>
              <td>
                {pr.paperWidthMm}×{pr.paperHeightMm} mm{pr.borderless ? ' · borderless' : ''}{pr.cutGuides ? ' · cut guides' : ''}
              </td>
              <td>{pr.perSheet === 2 ? '2 (cut in half)' : pr.perSheet === 8 ? '8 (4 across, 2 down)' : pr.perSheet === 4 ? '4 (2 × 2)' : '1'}</td>
              <td>
                {FIT_LABEL[pr.fit]}
                {(pr.offsetXMm || pr.offsetYMm || pr.scalePct !== 100) && (
                  <div className="field__hint">
                    Fine-tuned: {pr.offsetXMm} mm right, {pr.offsetYMm} mm down, {pr.scalePct}%
                  </div>
                )}
              </td>
              <td>{pr.confirmedAt ? <Badge tone="palm">Confirmed {formatManilaDateTime(pr.confirmedAt)}</Badge> : <Badge tone="sunset">Not confirmed</Badge>}</td>
              <td>
                {canEdit && (
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <Button size="sm" variant="ghost" icon="print" onClick={() => void act(() => api('printers:testPrint', { id: pr.id }), 'Test print sent')}>
                      Test print
                    </Button>
                    {pr.confirmedAt ? (
                      <Button size="sm" variant="ghost" onClick={() => void run(() => api('printers:confirmProfile', { id: pr.id, confirmed: false }), 'Marked as not confirmed')}>
                        Unconfirm
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" icon="check" onClick={() => void run(() => api('printers:confirmProfile', { id: pr.id, confirmed: true }), 'Test print confirmed')}>
                        It printed right
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" icon="edit" aria-label={`Edit ${pr.formatName} paper`} onClick={() => setEditing(pr)} />
                    <Button size="sm" variant="ghost" icon="trash" aria-label={`Delete ${pr.formatName} paper`} onClick={() => void run(() => api('printers:deleteProfile', { id: pr.id }), 'Paper setup removed')} />
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && (
        <Button size="sm" variant="ghost" icon="plus" onClick={() => setEditing('new')}>
          Add paper setup
        </Button>
      )}
      {editing && formats.data && (
        <ProfileModal
          printer={p}
          profile={editing === 'new' ? null : editing}
          formats={formats.data.map((f) => ({ id: f.id, name: f.name }))}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            onChange(r);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function ProfileModal({
  printer,
  profile,
  formats,
  onClose,
  onSaved
}: {
  printer: Printer;
  profile: PrintProfile | null;
  formats: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: (p: Printer[]) => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({
    formatId: profile?.formatId ?? formats[0]?.id ?? '',
    w: String(profile?.paperWidthMm ?? 101.6),
    h: String(profile?.paperHeightMm ?? 152.4),
    perSheet: (profile?.perSheet ?? 1) as PerSheet,
    fit: profile?.fit ?? ('exact' as ProfileFit),
    borderless: profile?.borderless ?? true,
    dx: String(profile?.offsetXMm ?? 0),
    dy: String(profile?.offsetYMm ?? 0),
    scale: String(profile?.scalePct ?? 100),
    cutGuides: profile?.cutGuides ?? false
  });
  const save = async () => {
    try {
      const r = await api('printers:saveProfile', {
        printerId: printer.id,
        formatId: f.formatId,
        paperWidthMm: Number(f.w),
        paperHeightMm: Number(f.h),
        perSheet: f.perSheet,
        fit: f.fit,
        borderless: f.borderless,
        offsetXMm: Number(f.dx) || 0,
        offsetYMm: Number(f.dy) || 0,
        scalePct: Number(f.scale) || 100,
        cutGuides: f.cutGuides
      });
      toast(profile ? 'Paper setup saved. Confirm it again with a test print.' : 'Paper setup added');
      onSaved(r);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    }
  };
  return (
    <Modal
      title={`Paper setup · ${printer.displayName}`}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()}>
            Save paper setup
          </Button>
        </>
      }
    >
      <div className="form-grid">
        <SelectField label="Print size" value={f.formatId} onChange={(e) => setF({ ...f, formatId: e.target.value })} options={formats.map((x) => ({ value: x.id, label: x.name }))} disabled={!!profile} />
        <SelectField
          label="Prints per sheet"
          value={String(f.perSheet)}
          onChange={(e) => setF({ ...f, perSheet: Number(e.target.value) as PerSheet })}
          options={[
            { value: '1', label: '1' },
            { value: '2', label: '2 side by side (cut in half)' },
            { value: '4', label: '4 in a 2 × 2 grid (Pocket Memories cards)' },
            { value: '8', label: '8, 4 across and 2 down (Pocket Memories mini strips)' }
          ]}
        />
        <TextField label="Paper width (mm)" inputMode="decimal" value={f.w} onChange={(e) => setF({ ...f, w: e.target.value })} hint="4R = 101.6, SELPHY postcard = 100" />
        <TextField label="Paper height (mm)" inputMode="decimal" value={f.h} onChange={(e) => setF({ ...f, h: e.target.value })} hint="4R = 152.4, SELPHY postcard = 148" />
        <SelectField label="Fit" value={f.fit} onChange={(e) => setF({ ...f, fit: e.target.value as ProfileFit })} options={(Object.keys(FIT_LABEL) as ProfileFit[]).map((k) => ({ value: k, label: FIT_LABEL[k] }))} />
        <Toggle label="Borderless" checked={f.borderless} onChange={(v) => setF({ ...f, borderless: v })} description="Choose the borderless paper in the printer's macOS settings too" />
        <Toggle label="Cut guides" checked={f.cutGuides} onChange={(v) => setF({ ...f, cutGuides: v })} description="Thin dashed lines between prints on one sheet, or around a print smaller than the paper" />
      </div>
      <h3 className="modal__subhead">Fine-tune position</h3>
      <p className="field__hint">Use this after a test print. If there is a white gap on the right edge, move right (a positive number); a gap on the left, move left (negative). A small enlarge (101 to 103%) hides thin gaps on every edge.</p>
      <div className="form-grid form-grid--3">
        <TextField label="Move right (mm)" inputMode="decimal" value={f.dx} onChange={(e) => setF({ ...f, dx: e.target.value })} hint="Negative moves left" />
        <TextField label="Move down (mm)" inputMode="decimal" value={f.dy} onChange={(e) => setF({ ...f, dy: e.target.value })} hint="Negative moves up" />
        <TextField label="Enlarge (%)" inputMode="decimal" value={f.scale} onChange={(e) => setF({ ...f, scale: e.target.value })} hint="100 = no change, 90 to 110" />
      </div>
    </Modal>
  );
}

/** Which printer prints each print size, for Tourist Mode ("tourist") or one event (its id). */
export function RoutesEditor({ scope }: { scope: string }) {
  const routes = useApi('printers:routes', { scope });
  const printers = useApi('printers:list');
  const canEdit = useCan('events.manage');
  const act = useAct();
  if (!routes.data || !printers.data) return <Spinner />;
  if (printers.data.length === 0) return <p className="field__hint">No printers added yet. Add them in Print Manager.</p>;
  return (
    <table className="table table--compact">
      <tbody>
        {routes.data.map((r) => {
          const options = printers.data!.filter((p) => p.enabled && p.profiles.some((pr) => pr.formatId === r.formatId));
          return (
            <tr key={r.formatId}>
              <td>
                <strong>{r.formatName}</strong>
              </td>
              <td style={{ width: '60%' }}>
                <SelectField
                  label={`Printer for ${r.formatName}`}
                  value={r.printerId ?? ''}
                  disabled={!canEdit}
                  onChange={async (e) => {
                    const next = routes.data!.map((x) => ({ formatId: x.formatId, printerId: x.formatId === r.formatId ? e.target.value || null : x.printerId }));
                    const res = await act(() => api('printers:setRoutes', { scope, routes: next }), 'Printer choice saved');
                    if (res) routes.setData(res);
                  }}
                  options={[
                    { value: '', label: scope === 'tourist' ? 'No printer (staff print manually)' : 'Same as Tourist Mode' },
                    ...options.map((p) => ({ value: p.id, label: `${p.displayName}${p.profiles.find((pr) => pr.formatId === r.formatId)?.confirmedAt ? '' : ' (test print not confirmed)'}` }))
                  ]}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** With `onReprint`, finished session prints get a Reprint button. */
export function JobsTable({ jobs, onChange, onReprint, empty = 'Nothing has been printed yet.' }: { jobs: PrintJob[] | null; onChange: () => void; onReprint?: (j: PrintJob) => void; empty?: string }) {
  const act = useAct();
  const canPrint = useCan('booth.launch');
  if (!jobs) return <Spinner />;
  if (jobs.length === 0) return <p className="field__hint">{empty}</p>;
  return (
    <table className="table table--compact">
      <thead>
        <tr>
          <th>Time</th>
          <th>What</th>
          <th>Printer</th>
          <th>Copies</th>
          <th>Status</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {jobs.map((j) => (
          <tr key={j.id}>
            <td>{formatManilaDateTime(j.createdAt)}</td>
            <td>{j.reason === 'test' ? `Test print${j.shortCode ? ` · ${j.shortCode}` : ''}` : j.reason === 'order' ? `App order ${j.shortCode ?? ''}` : `${j.reason === 'reprint' ? 'Reprint' : 'Session'} ${j.shortCode ?? ''}`}</td>
            <td>{j.printerName ?? '—'}</td>
            <td>
              {j.copies} ({j.sheets} sheet{j.sheets === 1 ? '' : 's'})
            </td>
            <td>
              <Badge tone={JOB_STATUS[j.status].tone}>{JOB_STATUS[j.status].text}</Badge>
              {j.error && <div className="field__hint job-error">{j.error}</div>}
            </td>
            <td>
              {canPrint && (
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  {onReprint && j.sessionId && j.status === 'completed' && (
                    <Button size="sm" variant="ghost" icon="print" aria-label={`Reprint ${j.shortCode}`} onClick={() => onReprint(j)}>
                      Reprint
                    </Button>
                  )}
                  {j.status === 'failed' && (
                    <Button size="sm" variant="ghost" icon="restore" onClick={async () => (await act(() => api('print:retry', { id: j.id }), 'Sent to the queue again'), onChange())}>
                      Retry
                    </Button>
                  )}
                  {(j.status === 'pending' || j.status === 'failed') && (
                    <Button size="sm" variant="ghost" icon="x" onClick={async () => (await act(() => api('print:cancel', { id: j.id }), 'Print cancelled'), onChange())}>
                      Cancel
                    </Button>
                  )}
                </div>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
