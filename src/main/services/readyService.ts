import { statfs } from 'node:fs/promises';
import type { PaperCount, ReadyCheck, ReadyItem } from '@shared/schemas/ready';
import type { DisplayInfo } from '@shared/schemas/session';
import { canBeSold } from '@shared/onBooth';
import { AppError } from '@shared/util/result';
import type { BackupService } from './backupService';
import type { Actor, Repos } from './context';
import type { KioskService } from './kioskService';
import type { PrintService } from './printService';
import type { ProductService } from './productService';
import type { TemplateService } from './templateService';
import type { ConnectivityStatus } from '@shared/schemas/booth';

const GB = 1024 ** 3;
const DAY_MS = 86_400_000;
const paperKey = (printerId: string) => `paper:${printerId}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What only the desktop shell can see. */
export interface ReadyShell {
  displays: DisplayInfo[];
  onBattery: boolean;
}

/**
 * The checks staff run before an event. Every line comes from the booth's own records or a live look at this Mac.
 * What cannot be read (paper, ink) is entered by staff and labelled that way. The camera is tested on the page itself.
 */
export class ReadyService {
  constructor(
    private repos: Repos,
    private kiosk: KioskService,
    private templates: TemplateService,
    private products: ProductService,
    private printing: PrintService,
    private backup: BackupService,
    private connectivity: () => ConnectivityStatus,
    private dataDir: string
  ) {}

  async check(shell: ReadyShell, now = new Date()): Promise<ReadyCheck> {
    const disk = await statfs(this.dataDir);
    return {
      checkedAt: now.toISOString(),
      items: [
        ...this.sale(),
        await this.printer(),
        this.jobs(),
        this.screen(shell.displays),
        shell.onBattery
          ? { id: 'power', label: 'Power', state: 'attention', detail: 'This Mac is running on its battery. Plug in the charger.', link: null }
          : { id: 'power', label: 'Power', state: 'ok', detail: 'Plugged in', link: null },
        storage(disk.bavail * disk.bsize),
        this.backupItem(now),
        this.internet(),
        this.uploads()
      ],
      paper: this.paper()
    };
  }

  setPaper(printerId: string, sheets: number, actor: Actor): PaperCount[] {
    if (!this.repos.printing.printer(printerId)) throw new AppError('NOT_FOUND', 'Printer not found');
    this.repos.boothState.set(paperKey(printerId), { sheets, at: new Date().toISOString() });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.paper_loaded', entityType: 'printer', entityId: printerId, details: { sheets } });
    return this.paper();
  }

  private scope() {
    const k = this.kiosk.config();
    return { mode: k.mode, eventId: k.eventId };
  }

  private sale(): ReadyItem[] {
    const scope = this.scope();
    const enabled = this.templates.available(scope);
    const products = this.products.available(scope);
    // The booth leaves out designs that no product prints.
    const designs = enabled.filter((t) => canBeSold(t.formatId, products));
    const unsold = [...new Set(enabled.filter((t) => !designs.includes(t)).map((t) => t.formatName))];
    const items: ReadyItem[] = [
      unsold.length
        ? { id: 'designs', label: 'Designs', state: designs.length ? 'attention' : 'problem', detail: `Guests see ${designs.length} of ${enabled.length} designs. No product for ${unsold.join(', ')}.`, link: '/products' }
        : designs.length
        ? { id: 'designs', label: 'Designs', state: 'ok', detail: `${plural(designs.length, 'design')} ready for guests`, link: null }
        : { id: 'designs', label: 'Designs', state: 'problem', detail: 'Guests have no design to choose from', link: scope.eventId ? `/events/${scope.eventId}` : '/templates' }
    ];
    if (products.length) {
      const unusable = products.filter((p) => !designs.some((d) => d.formatId === p.formatId));
      items.push(
        unusable.length
          ? { id: 'products', label: 'Products', state: 'attention', detail: `No design fits ${unusable.map((p) => p.name).join(', ')}`, link: '/products' }
          : { id: 'products', label: 'Products', state: 'ok', detail: `${plural(products.length, 'product')} on sale`, link: null }
      );
    }
    return items;
  }

  /** Every print size guests can choose needs a printer that macOS can see and a confirmed test print. */
  private async printer(): Promise<ReadyItem> {
    const item = (state: ReadyItem['state'], detail: string): ReadyItem => ({ id: 'printer', label: 'Printer', state, detail, link: state === 'ok' ? null : '/print' });
    const scope = this.scope();
    const formats = new Map(this.templates.available(scope).filter((t) => canBeSold(t.formatId, this.products.available(scope))).map((t) => [t.formatId, t.formatName]));
    const printers = await this.printing.listPrinters();
    if (printers.length === 0) return item('problem', 'No printer added yet');
    const names = new Set<string>();
    const untested: string[] = [];
    for (const [formatId, formatName] of formats) {
      const route = this.printing.resolveRoute(scope.eventId ?? 'tourist', formatId);
      const printer = printers.find((p) => p.id === route?.printerId);
      if (!route || !printer) return item('problem', `No printer is chosen for ${formatName}`);
      if (!printer.connected) return item('problem', `This Mac cannot find ${printer.displayName}. Turn it on and check the connection.`);
      names.add(printer.displayName);
      if (!route.profile.confirmed_at) untested.push(formatName);
    }
    if (untested.length) return item('attention', `Print a test and confirm it for ${untested.join(', ')}`);
    return item('ok', `${[...names].join(', ') || printers[0]!.displayName} found by this Mac. Paper and ink cannot be read, so check them by eye.`);
  }

  private jobs(): ReadyItem {
    const failed = this.repos.printing.countJobsByStatus('failed');
    const waiting = this.repos.printing.countJobsByStatus('pending') + this.repos.printing.countJobsByStatus('processing');
    const base = { id: 'jobs' as const, label: 'Print queue' };
    if (failed) return { ...base, state: 'attention', detail: `${plural(failed, 'print')} did not go through`, link: '/print' };
    return { ...base, state: 'ok', detail: waiting ? `${plural(waiting, 'print')} on the way` : 'Nothing waiting', link: null };
  }

  private screen(displays: DisplayInfo[]): ReadyItem {
    const external = displays.find((d) => !d.internal && !d.primary) ?? (displays.length > 1 ? displays.find((d) => !d.primary) : undefined);
    if (!external) return { id: 'screen', label: 'Guest screen', state: 'attention', detail: 'Only one screen is connected. Connect the touchscreen.', link: '/devices' };
    return { id: 'screen', label: 'Guest screen', state: 'ok', detail: `${external.label} is connected. Tap it once to check that touch works.`, link: null };
  }

  private backupItem(now: Date): ReadyItem {
    const b = this.backup.status();
    const base = { id: 'backup' as const, label: 'Backup', link: '/settings?tab=storage' as string | null };
    if (!b.folder) return { ...base, state: 'attention', detail: 'Not set up yet. Choose a USB drive in Settings, Storage and sync.' };
    if (b.lastError) return { ...base, state: 'attention', detail: b.lastError };
    if (!b.lastBackupAt) return { ...base, state: 'attention', detail: 'No backup made yet' };
    const days = Math.floor((now.getTime() - Date.parse(b.lastBackupAt)) / DAY_MS);
    if (days >= 3) return { ...base, state: 'attention', detail: `The last backup was ${days} days ago` };
    return { ...base, state: 'ok', detail: days === 0 ? 'Backed up in the last 24 hours' : `Last backup ${plural(days, 'day')} ago`, link: null };
  }

  private internet(): ReadyItem {
    const online = this.connectivity().online;
    return {
      id: 'internet',
      label: 'Internet',
      state: 'info',
      detail: online ? 'Online' : 'Offline. Photos and printing still work. Downloads by QR wait until the internet is back.',
      link: null
    };
  }

  private uploads(): ReadyItem {
    const c = this.repos.delivery.counts();
    const base = { id: 'uploads' as const, label: 'Guest downloads' };
    if (c.failed) return { ...base, state: 'attention', detail: `${plural(c.failed, 'photo')} could not be uploaded`, link: '/delivery' };
    return { ...base, state: c.waiting ? 'info' : 'ok', detail: c.waiting ? `${plural(c.waiting, 'photo')} waiting to upload` : 'Nothing waiting', link: null };
  }

  private paper(): PaperCount[] {
    return this.repos.printing
      .printers()
      .filter((p) => !!Number(p.enabled))
      .map((p) => {
        const s = this.repos.boothState.get<{ sheets: number; at: string }>(paperKey(p.id));
        return { printerId: p.id, printerName: p.display_name, loaded: s?.sheets ?? null, enteredAt: s?.at ?? null, sentSince: s ? this.repos.printing.sheetsSentSince(p.id, s.at) : 0 };
      });
  }
}

function storage(free: number): ReadyItem {
  const gb = free / GB;
  const detail = `${gb >= 10 ? Math.round(gb) : gb.toFixed(1)} GB free on this Mac`;
  const state = gb < 2 ? 'problem' : gb < 10 ? 'attention' : 'ok';
  return { id: 'storage', label: 'Storage', state, detail: state === 'ok' ? detail : `${detail}. Free up some space.`, link: null };
}
