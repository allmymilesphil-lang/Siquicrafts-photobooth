import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  profileInputSchema,
  sheetGrid,
  type PerSheet,
  type PrintJob,
  type PrintProfile,
  type PrintRoute,
  type Printer,
  type PrinterModel,
  type SheetPreview,
  type SheetSpec,
  type SystemPrinter
} from '@shared/schemas/printing';
import type { EventJobsFilter } from '@shared/schemas/eventDashboard';
import type { PrintFormat } from '@shared/schemas/printFormat';
import type { GuestPrintState, PrintPlan } from '@shared/schemas/session';
import { sessionConfigSchema } from '@shared/schemas/sessionConfig';
import { AppError } from '@shared/util/result';
import { perSheetOf, type JobRow, type ProfileRow } from '../db/repositories/printingRepo';
import { sheetHtml } from '../printing/sheet';
import { sniffImage } from './assetService';
import type { Actor, Repos } from './context';
import type { SessionService } from './sessionService';
import { zodFields } from './settingsService';

/** The operating-system side of printing, provided by Electron in main.ts (and by a fake in tests). */
export interface PrintBackend {
  list(): Promise<SystemPrinter[]>;
  /** Resolves when the operating system accepted the job; rejects with a readable reason otherwise. */
  print(spec: SheetSpec): Promise<void>;
}

export function detectModel(name: string): PrinterModel {
  const n = name.toLowerCase();
  if (/l8050|l-8050/.test(n)) return 'epson-l8050';
  if (/selphy|cp1500|cp-1500/.test(n)) return 'canon-selphy-cp1500';
  return 'other';
}

/**
 * Suggested paper setup for the two printers SiquiCrafts uses. They are starting points: each must be
 * confirmed with a real test print before it is marked confirmed.
 * - Epson L8050: 4R borderless; 2×6 strips print two per 4R sheet (cut in half).
 * - Canon SELPHY CP1500: postcard paper is 100×148 mm, a little smaller than 4R (101.6×152.4 mm), so 4R is
 *   cropped to fill and two strips per sheet are scaled down to fit.
 */
export function suggestedProfiles(model: PrinterModel, formats: PrintFormat[]) {
  const size = (w: number, h: number) => (f: PrintFormat) => Math.abs(f.widthMm - w) < 0.5 && Math.abs(f.heightMm - h) < 0.5;
  const strip = formats.find((f) => f.kind === 'strip' && size(50.8, 152.4)(f));
  const r4 = formats.find((f) => f.kind === 'photo' && size(101.6, 152.4)(f));
  // Pocket Memories: real size, several per sheet (both fit on 4R and on SELPHY postcard paper at exact size).
  const mini = formats.find(size(24, 72));
  const card = formats.find(size(48, 72));
  const out: Array<{ formatId: string; w: number; h: number; perSheet: PerSheet; fit: 'exact' | 'scale' | 'crop' }> = [];
  if (model === 'epson-l8050') {
    if (strip) out.push({ formatId: strip.id, w: 101.6, h: 152.4, perSheet: 2, fit: 'exact' });
    if (r4) out.push({ formatId: r4.id, w: 101.6, h: 152.4, perSheet: 1, fit: 'exact' });
    if (mini) out.push({ formatId: mini.id, w: 101.6, h: 152.4, perSheet: 8, fit: 'exact' });
    if (card) out.push({ formatId: card.id, w: 101.6, h: 152.4, perSheet: 4, fit: 'exact' });
  } else if (model === 'canon-selphy-cp1500') {
    if (strip) out.push({ formatId: strip.id, w: 100, h: 148, perSheet: 2, fit: 'scale' });
    if (r4) out.push({ formatId: r4.id, w: 100, h: 148, perSheet: 1, fit: 'crop' });
    if (mini) out.push({ formatId: mini.id, w: 100, h: 148, perSheet: 8, fit: 'exact' });
    if (card) out.push({ formatId: card.id, w: 100, h: 148, perSheet: 4, fit: 'exact' });
  }
  return out;
}

/** True when a design lies on its side compared with its print size, e.g. a 4R landscape (1800×1200) on 4R (4×6 in). */
export const isTurned = (imageW: number, imageH: number, itemW: number, itemH: number) => (imageW - imageH) * (itemW - itemH) < 0;

export class PrintService {
  private backend: PrintBackend | null = null;
  private lastSeen: SystemPrinter[] = [];
  private running = false;
  private onChange: () => void = () => {};

  constructor(private repos: Repos, private sessions: SessionService, private testDir: string) {
    this.repos.printing.failStuck(new Date().toISOString());
    this.addMissingSuggestions();
  }

  /** Printers added before a print size existed (e.g. Pocket Memories) get its suggested paper setup, unconfirmed.
   *  Existing paper setups are never changed. */
  addMissingSuggestions(): void {
    const formats = this.repos.templates.listFormats();
    const at = new Date().toISOString();
    for (const p of this.repos.printing.printers()) {
      for (const s of suggestedProfiles(p.model as PrinterModel, formats)) {
        if (this.repos.printing.profileFor(p.id, s.formatId)) continue;
        this.repos.printing.upsertProfile({ id: randomUUID(), printerId: p.id, formatId: s.formatId, w: s.w, h: s.h, perSheet: s.perSheet, fit: s.fit, borderless: true, at });
      }
    }
  }

  attach(backend: PrintBackend, onChange: () => void) {
    this.backend = backend;
    this.onChange = onChange;
    void this.systemPrinters().catch(() => []).then(() => this.onChange());
    void this.kick();
  }

  /** Overview summary from the printers added here and the last list macOS gave us. Never claims more than "connected". */
  status(): { state: 'connected' | 'disconnected' | 'not_configured'; detail: string } {
    const added = this.repos.printing.printers().filter((p) => !!Number(p.enabled));
    if (added.length === 0) return { state: 'not_configured', detail: 'No printer added yet. Add one in Print Manager.' };
    const online = added.filter((p) => this.lastSeen.some((s) => s.name === p.system_name));
    const failed = this.repos.printing.countJobsByStatus('failed');
    const failNote = failed > 0 ? ` · ${failed} failed print job${failed === 1 ? '' : 's'}` : '';
    if (online.length === 0) return { state: 'disconnected', detail: `${added.map((p) => p.display_name).join(', ')} not found on this computer${failNote}` };
    return { state: 'connected', detail: `${online.map((p) => p.display_name).join(', ')} found by macOS${failNote}` };
  }

  /* ---------------- Printers ---------------- */

  async systemPrinters(): Promise<SystemPrinter[]> {
    if (!this.backend) return [];
    this.lastSeen = await this.backend.list();
    return this.lastSeen;
  }

  async listPrinters(): Promise<Printer[]> {
    await this.systemPrinters().catch(() => []);
    return this.repos.printing.printers().map((p) => ({
      id: p.id,
      systemName: p.system_name,
      displayName: p.display_name,
      model: p.model as PrinterModel,
      enabled: !!Number(p.enabled),
      connected: this.lastSeen.some((s) => s.name === p.system_name),
      profiles: this.repos.printing.profiles(p.id).map(toProfile)
    }));
  }

  async addPrinter(systemName: string, actor: Actor): Promise<Printer[]> {
    const sys = (await this.systemPrinters()).find((p) => p.name === systemName);
    if (!sys) throw new AppError('NOT_FOUND', 'That printer is not connected to this computer');
    if (this.repos.printing.printerBySystemName(systemName)) throw new AppError('CONFLICT', 'This printer is already added');
    const id = randomUUID();
    const at = new Date().toISOString();
    const model = detectModel(`${sys.name} ${sys.displayName} ${sys.description}`);
    this.repos.db.transaction(() => {
      this.repos.printing.insertPrinter({ id, systemName, displayName: sys.displayName || sys.name, model, at });
      for (const s of suggestedProfiles(model, this.repos.templates.listFormats())) {
        this.repos.printing.upsertProfile({ id: randomUUID(), printerId: id, formatId: s.formatId, w: s.w, h: s.h, perSheet: s.perSheet, fit: s.fit, borderless: true, at });
      }
      this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.add', entityType: 'printer', entityId: id, details: { model } });
    });
    return this.listPrinters();
  }

  async updatePrinter(id: string, input: { displayName: string; model: PrinterModel; enabled: boolean }, actor: Actor): Promise<Printer[]> {
    if (!this.repos.printing.printer(id)) throw new AppError('NOT_FOUND', 'Printer not found');
    this.repos.printing.updatePrinter(id, { ...input, at: new Date().toISOString() });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.update', entityType: 'printer', entityId: id });
    return this.listPrinters();
  }

  async removePrinter(id: string, actor: Actor): Promise<Printer[]> {
    if (!this.repos.printing.printer(id)) throw new AppError('NOT_FOUND', 'Printer not found');
    this.repos.printing.deletePrinter(id);
    this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.remove', entityType: 'printer', entityId: id });
    return this.listPrinters();
  }

  async saveProfile(input: unknown, actor: Actor): Promise<Printer[]> {
    const parsed = profileInputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION', 'Please check the paper setup', zodFields(parsed.error.issues));
    const p = parsed.data;
    const f = this.repos.templates.getFormat(p.formatId);
    if (!f || !this.repos.printing.printer(p.printerId)) throw new AppError('NOT_FOUND', 'Printer or print size not found');
    const g = sheetGrid(p.perSheet);
    const itemW = f.widthMm * g.cols, itemH = f.heightMm * g.rows;
    if (p.perSheet > 2 && p.fit !== 'exact') throw new AppError('VALIDATION', 'Several pieces per sheet print at their real size. Choose "Exact size".', { fit: 'Use exact size' });
    if (p.fit === 'exact' && (itemW > p.paperWidthMm + 0.2 || itemH > p.paperHeightMm + 0.2)) {
      throw new AppError('VALIDATION', 'The print does not fit on this paper at full size. Choose "Scale to fit" or "Crop to fill".', { fit: 'Does not fit at exact size' });
    }
    this.repos.printing.upsertProfile({ id: randomUUID(), printerId: p.printerId, formatId: p.formatId, w: p.paperWidthMm, h: p.paperHeightMm, perSheet: p.perSheet, fit: p.fit, borderless: p.borderless, dx: p.offsetXMm, dy: p.offsetYMm, scale: p.scalePct, cutGuides: p.cutGuides, at: new Date().toISOString() });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.save_profile', entityType: 'printer', entityId: p.printerId });
    return this.listPrinters();
  }

  async deleteProfile(id: string, actor: Actor): Promise<Printer[]> {
    this.repos.printing.deleteProfile(id);
    this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.delete_profile', entityType: 'print_profile', entityId: id });
    return this.listPrinters();
  }

  /** Staff confirm (or un-confirm) that a real test print came out right. */
  async confirmProfile(id: string, confirmed: boolean, actor: Actor): Promise<Printer[]> {
    if (!this.repos.printing.profile(id)) throw new AppError('NOT_FOUND', 'Paper setup not found');
    this.repos.printing.confirmProfile(id, confirmed ? new Date().toISOString() : null);
    this.repos.audit.record({ actorUserId: actor.userId, action: confirmed ? 'printers.confirm_profile' : 'printers.unconfirm_profile', entityType: 'print_profile', entityId: id });
    return this.listPrinters();
  }

  /* ---------------- Routes ---------------- */

  routes(scope: string): PrintRoute[] {
    const saved = this.repos.printing.routes(scope);
    return this.repos.templates
      .listFormats()
      .filter((f) => f.enabled)
      .map((f) => ({ formatId: f.id, formatName: f.name, printerId: saved.find((r) => r.format_id === f.id)?.printer_id ?? null }));
  }

  setRoutes(scope: string, routes: Array<{ formatId: string; printerId: string | null }>, actor: Actor): PrintRoute[] {
    if (scope !== 'tourist' && !this.repos.events.get(scope)) throw new AppError('NOT_FOUND', 'Event not found');
    const clean: Array<{ formatId: string; printerId: string }> = [];
    for (const r of routes) {
      if (!r.printerId) continue;
      if (!this.repos.printing.profileFor(r.printerId, r.formatId)) {
        throw new AppError('VALIDATION', 'That printer has no paper setup for this print size. Add one in Print Manager first.');
      }
      clean.push({ formatId: r.formatId, printerId: r.printerId });
    }
    this.repos.db.transaction(() => {
      this.repos.printing.setRoutes(scope, clean);
      this.repos.audit.record({ actorUserId: actor.userId, action: 'printers.set_routes', entityType: scope === 'tourist' ? 'settings' : 'event', entityId: scope });
    });
    return this.routes(scope);
  }

  /** Printer for a print size in Tourist Mode or an event. An event with no choice uses the Tourist Mode printer. */
  resolveRoute(scope: string, formatId: string): { printerId: string; profile: ProfileRow } | null {
    const pick = (sc: string) => this.repos.printing.routes(sc).find((r) => r.format_id === formatId)?.printer_id;
    const printerId = pick(scope) ?? (scope !== 'tourist' ? pick('tourist') : undefined);
    if (!printerId) return null;
    const printer = this.repos.printing.printer(printerId);
    const profile = this.repos.printing.profileFor(printerId, formatId);
    if (!printer || !Number(printer.enabled) || !profile) return null;
    return { printerId, profile };
  }

  /* ---------------- Jobs ---------------- */

  jobs(limit = 100): PrintJob[] {
    return this.repos.printing.jobs(limit).map(toJob);
  }

  jobsForEvent(f: EventJobsFilter): { items: PrintJob[]; total: number } {
    const { rows, total } = this.repos.printing.jobsForEvent(f.id, f.status, f.limit, f.offset);
    return { items: rows.map(toJob), total };
  }

  jobsForSession(sessionId: string): PrintJob[] {
    return this.repos.printing.jobsForSession(sessionId).map(toJob);
  }

  /**
   * Queues the session's print. 'session' is the automatic/first print and can exist only once per session
   * (duplicate protection); staff use 'reprint' for extra copies.
   */
  printSession(sessionId: string, reason: 'session' | 'reprint', actor: Actor, copiesOverride?: number): PrintJob {
    const s = this.repos.sessions.get(sessionId);
    if (!s) throw new AppError('NOT_FOUND', 'Session not found');
    if (s.status !== 'completed') throw new AppError('CONFLICT', 'Only completed sessions can be printed');
    this.sessions.finalFile(sessionId); // throws if the print file is gone
    const t = this.repos.templates.getVersion(s.template_version_id!);
    const tpl = t ? this.repos.templates.getTemplate(t.template_id) : undefined;
    if (!tpl) throw new AppError('NOT_FOUND', 'The design of this session no longer exists');
    const scope = s.mode === 'event' && s.event_id ? s.event_id : 'tourist';
    const route = this.resolveRoute(scope, tpl.format_id);
    if (!route) throw new AppError('NOT_AVAILABLE', 'No printer is chosen for this print size. Choose one in Print Manager.');
    if (reason === 'session' && this.repos.printing.jobsForSession(sessionId).some((j) => j.reason === 'session')) {
      throw new AppError('CONFLICT', 'This session was already sent to print. Use Reprint for another copy.');
    }
    const product = s.product_id ? this.repos.products.get(s.product_id) : undefined;
    const config = sessionConfigSchema.parse(JSON.parse(s.session_config_json));
    const copies = copiesOverride ?? (product ? Number(product.copies) * Number(s.quantity ?? 1) : Math.max(1, config.printQuantity));
    const sets = product && !copiesOverride ? Number(s.quantity ?? 1) : 1;
    const perSheet = perSheetOf(route.profile);
    const id = randomUUID();
    this.repos.db.transaction(() => {
      this.repos.printing.insertJob({
        id,
        sessionId,
        printerId: route.printerId,
        profileId: route.profile.id,
        copies,
        // Every set a guest pays for gets its own whole sheets.
        sheets: Math.ceil(copies / sets / perSheet) * sets,
        reason,
        at: new Date().toISOString()
      });
      this.repos.audit.record({ actorUserId: actor.userId, action: `print.${reason}`, entityType: 'session', entityId: sessionId });
    });
    void this.kick();
    return toJob(this.repos.printing.job(id)!);
  }

  /**
   * What the guest gets for one set of this session's design, for the "Happy with it?" screen. A sheet is always printed
   * full, so one "copy" of a strip still gives two strips. Without a chosen printer, 2×6 strips count as two per sheet:
   * that is how every strip setup here prints them.
   */
  plan(sessionId: string): PrintPlan {
    const s = this.repos.sessions.get(sessionId);
    const v = s?.template_version_id ? this.repos.templates.getVersion(s.template_version_id) : undefined;
    const tpl = v && this.repos.templates.getTemplate(v.template_id);
    if (!s || !tpl) throw new AppError('NOT_FOUND', 'Session not found');
    const route = this.resolveRoute(s.mode === 'event' && s.event_id ? s.event_id : 'tourist', tpl.format_id);
    const product = s.product_id ? this.repos.products.get(s.product_id) : undefined;
    const config = sessionConfigSchema.parse(JSON.parse(s.session_config_json));
    const perSheet = route ? perSheetOf(route.profile) : tpl.format_id === this.stripFormat()?.id ? 2 : null;
    const copies = product ? Number(product.copies) : Math.max(1, config.printQuantity);
    return { copies: Math.ceil(copies / (perSheet ?? 1)) * (perSheet ?? 1), perSheet };
  }

  /** Where the first print of a session is in the queue. "Sent" is all macOS tells us; nothing here claims it came out. */
  guestState(sessionId: string): GuestPrintState {
    const job = this.repos.printing.jobsForSession(sessionId).find((j) => j.reason === 'session');
    if (!job || job.status === 'cancelled') return 'none';
    return job.status === 'pending' ? 'waiting' : job.status === 'processing' ? 'sending' : job.status === 'completed' ? 'sent' : 'failed';
  }

  private stripFormat() {
    return this.repos.templates.listFormats().find((f) => f.kind === 'strip' && Math.abs(f.widthMm - 50.8) < 0.5 && Math.abs(f.heightMm - 152.4) < 0.5);
  }

  /** The 2×6 strip print size and the Tourist Mode printer chosen for it (used for app print orders). */
  stripRoute(): { formatId: string; printerId: string; profile: ProfileRow } | null {
    const strip = this.stripFormat();
    if (!strip) return null;
    const r = this.resolveRoute('tourist', strip.id);
    return r ? { formatId: strip.id, ...r } : null;
  }

  /** Queues a customer-app print order (its strip file is already saved on this Mac). */
  printOrder(input: { orderId: string; label: string; imagePath: string; strips: number }, actor: Actor): PrintJob {
    const route = this.stripRoute();
    if (!route) throw new AppError('NOT_AVAILABLE', 'No printer is chosen for 2×6 strips in Tourist Mode. Choose one in Print Manager.');
    const id = randomUUID();
    const perSheet = perSheetOf(route.profile);
    this.repos.db.transaction(() => {
      this.repos.printing.insertJob({
        id,
        sessionId: null,
        printerId: route.printerId,
        profileId: route.profile.id,
        copies: input.strips,
        sheets: Math.ceil(input.strips / perSheet),
        reason: 'order',
        at: new Date().toISOString(),
        orderId: input.orderId,
        orderLabel: input.label,
        imagePath: input.imagePath
      });
      this.repos.audit.record({ actorUserId: actor.userId, action: 'print.order', entityType: 'print_order', entityId: input.orderId });
    });
    void this.kick();
    return toJob(this.repos.printing.job(id)!);
  }

  jobsForOrder(orderId: string): PrintJob[] {
    return this.repos.printing.jobsForOrder(orderId).map(toJob);
  }

  /** One sheet that outlines the print area, to check paper, borderless and alignment on the real printer. */
  printTest(profileId: string, actor: Actor): PrintJob {
    const p = this.repos.printing.profile(profileId);
    if (!p) throw new AppError('NOT_FOUND', 'Paper setup not found');
    const id = randomUUID();
    this.repos.printing.insertJob({ id, sessionId: null, printerId: p.printer_id, profileId, copies: 1, sheets: 1, reason: 'test', at: new Date().toISOString() });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'print.test', entityType: 'print_profile', entityId: profileId });
    void this.kick();
    return toJob(this.repos.printing.job(id)!);
  }

  /** The printer, paper and print size one event design uses. */
  private designRoute(designId: string) {
    const d = this.repos.eventDesigns.get(designId);
    const t = d && this.repos.templates.getTemplate(d.template_id);
    if (!d || !t) throw new AppError('NOT_FOUND', 'Design not found');
    const route = this.resolveRoute(d.event_id, t.format_id);
    if (!route) throw new AppError('NOT_AVAILABLE', `No printer is chosen for ${t.format_name}. Choose one under "Printing for this event".`);
    return { ...route, printer: this.repos.printing.printer(route.printerId)!, name: t.name };
  }

  /** The sheet as it will be printed: paper size, fit, position, cut guides and turning included. */
  previewDesign(designId: string, png: string): SheetPreview {
    const { printer, profile } = this.designRoute(designId);
    const image = decodePng(png);
    const spec = this.imageSpec(this.baseSpec(printer, profile, 1), image);
    return {
      html: sheetHtml(spec, `data:image/png;base64,${png}`),
      printerName: printer.display_name,
      paperWidthMm: spec.paperWidthMm,
      paperHeightMm: spec.paperHeightMm,
      perSheet: spec.perSheet,
      fit: spec.fit,
      borderless: !!Number(profile.borderless),
      cutGuides: !!spec.cutGuides,
      confirmed: !!profile.confirmed_at,
      connected: this.lastSeen.some((x) => x.name === printer.system_name)
    };
  }

  /** Prints one sheet of an event design with sample photos, on the printer the event uses. */
  printDesignTest(designId: string, png: string, actor: Actor): PrintJob {
    const { printerId, profile, name } = this.designRoute(designId);
    const image = decodePng(png);
    mkdirSync(this.testDir, { recursive: true });
    // One file per design, replaced by its next test print.
    const imagePath = join(this.testDir, `${designId}.png`);
    writeFileSync(imagePath, image.bytes);
    const id = randomUUID();
    this.repos.printing.insertJob({ id, sessionId: null, printerId, profileId: profile.id, copies: 1, sheets: 1, reason: 'test', at: new Date().toISOString(), orderLabel: name.slice(0, 80), imagePath });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'print.design_test', entityType: 'event_design', entityId: designId });
    void this.kick();
    return toJob(this.repos.printing.job(id)!);
  }

  retry(jobId: string, actor: Actor): PrintJob {
    const j = this.repos.printing.job(jobId);
    if (!j) throw new AppError('NOT_FOUND', 'Print job not found');
    if (j.status !== 'failed') throw new AppError('CONFLICT', 'Only failed jobs can be retried');
    this.repos.printing.setJob(jobId, 'pending', null, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: 'print.retry', entityType: 'print_job', entityId: jobId });
    void this.kick();
    return toJob(this.repos.printing.job(jobId)!);
  }

  cancel(jobId: string, actor: Actor): PrintJob {
    const j = this.repos.printing.job(jobId);
    if (!j) throw new AppError('NOT_FOUND', 'Print job not found');
    if (j.status !== 'pending' && j.status !== 'failed') throw new AppError('CONFLICT', 'This job can no longer be cancelled here');
    this.repos.printing.setJob(jobId, 'cancelled', null, new Date().toISOString());
    this.repos.audit.record({ actorUserId: actor.userId, action: 'print.cancel', entityType: 'print_job', entityId: jobId });
    return toJob(this.repos.printing.job(jobId)!);
  }

  /** Sends pending jobs to the operating system one at a time. */
  async kick(): Promise<void> {
    if (this.running || !this.backend) return;
    this.running = true;
    try {
      for (let j = this.repos.printing.nextPending(); j; j = this.repos.printing.nextPending()) {
        const at = () => new Date().toISOString();
        this.repos.printing.setJob(j.id, 'processing', null, at(), true);
        this.onChange();
        try {
          await this.backend.print(this.specFor(j));
          this.repos.printing.setJob(j.id, 'completed', null, at());
          if (j.session_id) this.repos.db.run("UPDATE sessions SET print_status = 'sent' WHERE id = ?", [j.session_id]);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          this.repos.printing.setJob(j.id, 'failed', msg.slice(0, 300) || 'The printer did not accept the job', at());
          if (j.session_id) this.repos.db.run("UPDATE sessions SET print_status = 'failed' WHERE id = ?", [j.session_id]);
        }
        this.onChange();
      }
    } finally {
      this.running = false;
    }
  }

  private baseSpec(printer: { system_name: string }, profile: ProfileRow, sheets: number): Omit<SheetSpec, 'imagePath'> {
    const f = this.repos.templates.getFormat(profile.format_id)!;
    return {
      printerSystemName: printer.system_name,
      paperWidthMm: Number(profile.paper_width_mm),
      paperHeightMm: Number(profile.paper_height_mm),
      perSheet: perSheetOf(profile) as PerSheet,
      fit: profile.fit as SheetSpec['fit'],
      itemWidthMm: f.widthMm + 2 * f.bleedMm,
      itemHeightMm: f.heightMm + 2 * f.bleedMm,
      copies: sheets,
      offsetXMm: Number(profile.offset_x_mm ?? 0),
      offsetYMm: Number(profile.offset_y_mm ?? 0),
      scalePct: Number(profile.scale_pct ?? 100),
      ...(Number(profile.cut_guides) ? { cutGuides: true } : {})
    };
  }

  private imageSpec(base: Omit<SheetSpec, 'imagePath'>, image: { width: number; height: number; path?: string }): SheetSpec {
    const rotate = isTurned(image.width, image.height, base.itemWidthMm, base.itemHeightMm);
    return { ...base, imagePath: image.path ?? '', ...(rotate ? { rotate } : {}) };
  }

  private specFor(j: JobRow): SheetSpec {
    const printer = j.printer_id ? this.repos.printing.printer(j.printer_id) : undefined;
    const profile = j.profile_id ? this.repos.printing.profile(j.profile_id) : undefined;
    if (!printer || !profile) throw new AppError('NOT_FOUND', 'The printer or its paper setup was removed');
    if (!Number(printer.enabled)) throw new AppError('NOT_AVAILABLE', 'This printer is turned off in Print Manager');
    const base = this.baseSpec(printer, profile, Number(j.sheets));
    if (j.reason === 'test' && j.image_path) {
      if (!existsSync(j.image_path)) throw new AppError('NOT_FOUND', 'The test print file is gone. Send the test print again from the event.');
      const info = sniffImage(readFileSync(j.image_path));
      return this.imageSpec(base, { width: info?.width ?? 0, height: info?.height ?? 0, path: j.image_path });
    }
    if (j.reason === 'test') return { ...base, imagePath: '', test: true };
    if (j.reason === 'order') {
      if (!j.image_path || !existsSync(j.image_path)) throw new AppError('NOT_FOUND', 'The order file is gone from this Mac. Open Print orders and print it again.');
      return { ...base, imagePath: j.image_path };
    }
    const final = this.repos.sessions.fileAt(j.session_id!, 'final', 0);
    return this.imageSpec(base, { width: Number(final?.width ?? 0), height: Number(final?.height ?? 0), path: this.sessions.finalFile(j.session_id!).path });
  }
}

function decodePng(data: string): { bytes: Buffer; width: number; height: number } {
  const bytes = Buffer.from(data, 'base64');
  const info = sniffImage(bytes);
  if (info?.mime !== 'image/png') throw new AppError('VALIDATION', 'The design picture must be a PNG image');
  return { bytes, width: info.width, height: info.height };
}

function toProfile(r: ProfileRow): PrintProfile {
  return {
    id: r.id,
    printerId: r.printer_id,
    formatId: r.format_id,
    formatName: r.format_name,
    paperWidthMm: Number(r.paper_width_mm),
    paperHeightMm: Number(r.paper_height_mm),
    perSheet: perSheetOf(r) as PerSheet,
    fit: r.fit as PrintProfile['fit'],
    borderless: !!Number(r.borderless),
    offsetXMm: Number(r.offset_x_mm ?? 0),
    offsetYMm: Number(r.offset_y_mm ?? 0),
    scalePct: Number(r.scale_pct ?? 100),
    cutGuides: !!Number(r.cut_guides),
    confirmedAt: r.confirmed_at
  };
}

function toJob(r: JobRow): PrintJob {
  return {
    id: r.id,
    orderId: r.order_id ?? null,
    sessionId: r.session_id,
    shortCode: r.short_code,
    status: r.status as PrintJob['status'],
    reason: r.reason as PrintJob['reason'],
    copies: Number(r.copies),
    sheets: Number(r.sheets),
    printerName: r.printer_name,
    error: r.error,
    attempts: Number(r.attempts),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}
