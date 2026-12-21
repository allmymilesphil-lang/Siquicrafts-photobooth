import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { orderLabel, type PrintOrder, type PrintOrdersInfo } from '@shared/schemas/printOrders';
import type { PrintJob } from '@shared/schemas/printing';
import { AppError } from '@shared/util/result';
import { CloudError, type CloudPrintOrder } from '../cloud/cloudClient';
import type { Actor, Repos } from './context';
import type { DeliveryService } from './deliveryService';
import type { PrintService } from './printService';

const MAX_FILE_BYTES = 15 * 1024 * 1024;

/**
 * Own-photo print orders from the SiquiCrafts customer app, printed on the booth's strip printer. Orders are read
 * through the booth's cloud connection; the strip file is saved on this Mac and printed with the same paper setup
 * (and fine-tune) as booth strips. Status changes go back to SiquiCrafts Studio.
 */
export class PrintOrderService {
  private cache = new Map<string, CloudPrintOrder>();

  constructor(
    private repos: Repos,
    private delivery: DeliveryService,
    private printing: PrintService,
    private dir: string
  ) {}

  private access() {
    const a = this.delivery.access();
    if (!a) throw new AppError('NOT_AVAILABLE', 'Connect this booth to the SiquiCrafts cloud first (QR and Photo Delivery).');
    return a;
  }

  private printerName(): string | null {
    const r = this.printing.stripRoute();
    return r ? this.repos.printing.printer(r.printerId)?.display_name ?? null : null;
  }

  async list(): Promise<PrintOrdersInfo> {
    const a = this.delivery.access();
    const printerName = this.printerName();
    if (!a) return { state: 'not_connected', message: 'Connect this booth to the SiquiCrafts cloud first (QR and Photo Delivery).', orders: [], printerName };
    try {
      const { orders } = await this.delivery.cloud.printOrders(a.target, a.key);
      this.cache = new Map(orders.map((o) => [o.id, o]));
      return { state: 'ok', message: null, orders: orders.map((o) => this.toOrder(o)), printerName };
    } catch (e) {
      const err = e instanceof CloudError ? e : null;
      if (err?.code === 'offline') return { state: 'offline', message: err.message, orders: [], printerName };
      return { state: 'error', message: e instanceof Error ? e.message : String(e), orders: [], printerName };
    }
  }

  private toOrder(o: CloudPrintOrder): PrintOrder {
    const jobs = this.printing.jobsForOrder(o.id);
    const last = jobs[jobs.length - 1];
    return {
      id: o.id,
      label: orderLabel(o.orderNo),
      productName: o.productName,
      sheets: o.qty,
      status: o.status,
      customerName: o.customerName,
      totalPhp: o.total,
      paidPhp: o.paid,
      createdAt: o.createdAt,
      hasStrip: o.hasStrip,
      lastJob: last ? { status: last.status, error: last.error, updatedAt: last.updatedAt } : null
    };
  }

  /** Downloads the order's strip, queues it on the strip printer and marks the order "printing" in Studio. */
  async print(id: string, actor: Actor): Promise<PrintJob> {
    const a = this.access();
    let o = this.cache.get(id);
    if (!o) {
      await this.list();
      o = this.cache.get(id);
    }
    if (!o) throw new AppError('NOT_FOUND', 'This order is no longer open. Refresh the list.');
    if (!this.printing.stripRoute()) throw new AppError('NOT_AVAILABLE', 'No printer is chosen for 2×6 strips in Tourist Mode. Choose one in Print Manager.');
    const f = await this.delivery.cloud.printOrderFile(a.target, a.key, id).catch((e) => {
      throw new AppError('NOT_AVAILABLE', e instanceof Error ? e.message : 'Could not download the order file.');
    });
    const bytes = Buffer.from(f.data, 'base64');
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES || (!png && !jpg)) throw new AppError('VALIDATION', 'The order file is not a usable image.');
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, `${id}.${png ? 'png' : 'jpg'}`);
    writeFileSync(path, bytes);
    const job = this.printing.printOrder({ orderId: id, label: orderLabel(o.orderNo), imagePath: path, strips: o.qty * 2 }, actor);
    if (o.status === 'received') {
      await this.delivery.cloud.setPrintOrderStatus(a.target, a.key, id, 'printing').then(
        () => this.cache.set(id, { ...o!, status: 'printing' }),
        () => undefined // printing goes ahead; staff can still mark it later
      );
    }
    return job;
  }

  async setStatus(id: string, status: 'printing' | 'ready', actor: Actor): Promise<PrintOrdersInfo> {
    const a = this.access();
    try {
      await this.delivery.cloud.setPrintOrderStatus(a.target, a.key, id, status);
    } catch (e) {
      throw new AppError('NOT_AVAILABLE', e instanceof Error ? e.message : 'Could not update the order.');
    }
    this.repos.audit.record({ actorUserId: actor.userId, action: `print_order.${status}`, entityType: 'print_order', entityId: id });
    return this.list();
  }
}
