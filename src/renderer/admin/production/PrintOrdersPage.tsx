import { useState } from 'react';
import type { PrintOrder, PrintOrderStatus } from '@shared/schemas/printOrders';
import { formatManilaDateTime } from '@shared/util/time';
import { Alert, Badge, Button, Card, EmptyState, Spinner, useToast, type Tone } from '../../design-system/components';
import { api, ApiError, useApi } from '../../lib/api';
import { PageHeader } from '../AdminLayout';
import { useCan } from '../auth';
import { JOB_STATUS } from './PrintManagerPage';

const ORDER_STATUS: Record<PrintOrderStatus, { text: string; tone: Tone }> = {
  received: { text: 'New', tone: 'sunset' },
  printing: { text: 'Printing', tone: 'ocean' },
  ready: { text: 'Ready for pickup', tone: 'palm' }
};

const peso = (n: number) => `₱${n.toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

/** Own-photo strip orders customers placed in the SiquiCrafts app, printed here on the strip printer. */
export function PrintOrdersPage() {
  const info = useApi('printOrders:list', undefined, { pollMs: 45000 });
  const canPrint = useCan('booth.launch');
  const d = info.data;
  return (
    <>
      <PageHeader title="App print orders" subtitle="Strips customers made from their own photos in the SiquiCrafts app. Print them here on the strip printer." />
      <div className="stack-lg">
        <Alert tone="info">
          Each order is one SELPHY sheet per copy ordered, with the customer's strip printed twice (cut down the middle). The booth uses the same
          paper setup and fine-tune as booth strips. Payment and pickup are still handled in SiquiCrafts Studio.
        </Alert>
        <Card
          title="Open orders"
          subtitle={d?.printerName ? `Prints on ${d.printerName} (2×6 strips, Tourist Mode)` : undefined}
          actions={
            <Button size="sm" variant="ghost" icon="restore" onClick={() => void info.reload()}>
              Refresh
            </Button>
          }
        >
          {!d ? (
            <Spinner />
          ) : d.state !== 'ok' ? (
            <Alert tone={d.state === 'not_connected' ? 'info' : 'warn'}>{d.message}</Alert>
          ) : (
            <>
              {!d.printerName && (
                <Alert tone="warn">No printer is chosen for 2×6 strips in Tourist Mode yet. Choose one in Print Manager → Tourist Mode printers.</Alert>
              )}
              {d.orders.length === 0 ? (
                <EmptyState icon="print" title="No open print orders">New orders from the app show up here. The list refreshes on its own.</EmptyState>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Customer</th>
                      <th>Sheets</th>
                      <th>Paid</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {d.orders.map((o) => (
                      <OrderRow key={o.id} o={o} canPrint={canPrint && !!d.printerName} canMark={canPrint} onChange={() => void info.reload()} />
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}

function OrderRow({ o, canPrint, canMark, onChange }: { o: PrintOrder; canPrint: boolean; canMark: boolean; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      onChange();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const printed = !!o.lastJob;
  return (
    <tr data-order={o.label}>
      <td>
        <strong>{o.label}</strong>
        <div className="field__hint">
          {o.productName} · {formatManilaDateTime(o.createdAt)}
        </div>
      </td>
      <td>{o.customerName ?? '—'}</td>
      <td>
        {o.sheets} ({o.sheets * 2} strips)
      </td>
      <td>
        {peso(o.paidPhp)}
        {o.totalPhp != null && ` of ${peso(o.totalPhp)}`}
      </td>
      <td>
        <Badge tone={ORDER_STATUS[o.status].tone}>{ORDER_STATUS[o.status].text}</Badge>
        {o.lastJob && (
          <div className="field__hint">
            This Mac: <Badge tone={JOB_STATUS[o.lastJob.status].tone}>{JOB_STATUS[o.lastJob.status].text}</Badge>
            {o.lastJob.error && <div className="job-error">{o.lastJob.error}</div>}
          </div>
        )}
        {!o.hasStrip && <div className="field__hint">No single strip file: download the print sheet in SiquiCrafts Studio.</div>}
      </td>
      <td>
        <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {o.hasStrip && (
            <Button size="sm" variant={printed ? 'ghost' : 'primary'} icon="print" disabled={!canPrint || busy} onClick={() => void run(() => api('printOrders:print', { id: o.id }), 'Sent to the printer')}>
              {printed ? 'Print again' : 'Print'}
            </Button>
          )}
          {o.status !== 'ready' && (
            <Button size="sm" variant="ghost" icon="check" disabled={!canMark || busy} onClick={() => void run(() => api('printOrders:setStatus', { id: o.id, status: 'ready' }), `${o.label} marked ready for pickup`)}>
              Mark ready
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}
