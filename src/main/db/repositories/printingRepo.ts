import type { Db } from '../sqlite';

export interface PrinterRow { id: string; system_name: string; display_name: string; model: string; enabled: number; created_at: string; updated_at: string }
export interface ProfileRow {
  id: string; printer_id: string; format_id: string; paper_width_mm: number; paper_height_mm: number; per_sheet: number;
  fit: string; borderless: number; offset_x_mm: number; offset_y_mm: number; scale_pct: number; sheet_grid?: number | null; cut_guides: number; confirmed_at: string | null; created_at: string; updated_at: string; format_name: string;
}
/** Prints per sheet of a paper setup: a grid (4 or 8) when set, else 1 or 2. */
export const perSheetOf = (r: Pick<ProfileRow, 'per_sheet' | 'sheet_grid'>) => Number(r.sheet_grid) || Number(r.per_sheet) || 1;

export interface JobRow {
  id: string; session_id: string | null; status: string; copies: number; error: string | null; created_at: string; updated_at: string;
  printer_id: string | null; profile_id: string | null; sheets: number; reason: string; attempts: number;
  short_code: string | null; printer_name: string | null;
  order_id: string | null; order_label: string | null; image_path: string | null;
}

export class PrintingRepo {
  constructor(private db: Db) {}

  /* printers */
  printers(): PrinterRow[] {
    return this.db.all<PrinterRow>('SELECT * FROM printers ORDER BY display_name');
  }
  printer(id: string): PrinterRow | undefined {
    return this.db.get<PrinterRow>('SELECT * FROM printers WHERE id = ?', [id]);
  }
  printerBySystemName(name: string): PrinterRow | undefined {
    return this.db.get<PrinterRow>('SELECT * FROM printers WHERE system_name = ?', [name]);
  }
  insertPrinter(r: { id: string; systemName: string; displayName: string; model: string; at: string }) {
    this.db.run('INSERT INTO printers (id, system_name, display_name, model, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)', [
      r.id, r.systemName, r.displayName, r.model, r.at, r.at
    ]);
  }
  updatePrinter(id: string, r: { displayName: string; model: string; enabled: boolean; at: string }) {
    this.db.run('UPDATE printers SET display_name = ?, model = ?, enabled = ?, updated_at = ? WHERE id = ?', [r.displayName, r.model, r.enabled ? 1 : 0, r.at, id]);
  }
  deletePrinter(id: string) {
    this.db.run('DELETE FROM printers WHERE id = ?', [id]);
  }

  /* profiles */
  profiles(printerId?: string): ProfileRow[] {
    return this.db.all<ProfileRow>(
      `SELECT p.*, f.name AS format_name FROM print_profiles p JOIN print_formats f ON f.id = p.format_id
       ${printerId ? 'WHERE p.printer_id = ?' : ''} ORDER BY f.name`,
      printerId ? [printerId] : []
    );
  }
  profile(id: string): ProfileRow | undefined {
    return this.db.get<ProfileRow>('SELECT p.*, f.name AS format_name FROM print_profiles p JOIN print_formats f ON f.id = p.format_id WHERE p.id = ?', [id]);
  }
  profileFor(printerId: string, formatId: string): ProfileRow | undefined {
    return this.db.get<ProfileRow>(
      'SELECT p.*, f.name AS format_name FROM print_profiles p JOIN print_formats f ON f.id = p.format_id WHERE p.printer_id = ? AND p.format_id = ?',
      [printerId, formatId]
    );
  }
  upsertProfile(r: { id: string; printerId: string; formatId: string; w: number; h: number; perSheet: number; fit: string; borderless: boolean; dx?: number; dy?: number; scale?: number; cutGuides?: boolean; at: string }) {
    const guides = r.cutGuides ? 1 : 0;
    const dx = r.dx ?? 0, dy = r.dy ?? 0, scale = r.scale ?? 100;
    const per = r.perSheet > 2 ? 1 : r.perSheet, grid = r.perSheet > 2 ? r.perSheet : null;
    const existing = this.profileFor(r.printerId, r.formatId);
    if (existing) {
      const changed =
        existing.paper_width_mm !== r.w || existing.paper_height_mm !== r.h || perSheetOf(existing) !== r.perSheet || existing.fit !== r.fit || !!Number(existing.borderless) !== r.borderless ||
        Number(existing.offset_x_mm) !== dx || Number(existing.offset_y_mm) !== dy || Number(existing.scale_pct) !== scale || Number(existing.cut_guides) !== guides;
      // Any change to how it prints needs a new confirmed test print.
      this.db.run(
        `UPDATE print_profiles SET paper_width_mm = ?, paper_height_mm = ?, per_sheet = ?, sheet_grid = ?, fit = ?, borderless = ?, offset_x_mm = ?, offset_y_mm = ?, scale_pct = ?, cut_guides = ?, updated_at = ?${changed ? ', confirmed_at = NULL' : ''} WHERE id = ?`,
        [r.w, r.h, per, grid, r.fit, r.borderless ? 1 : 0, dx, dy, scale, guides, r.at, existing.id]
      );
      return existing.id;
    }
    this.db.run(
      `INSERT INTO print_profiles (id, printer_id, format_id, paper_width_mm, paper_height_mm, per_sheet, sheet_grid, fit, borderless, offset_x_mm, offset_y_mm, scale_pct, cut_guides, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.printerId, r.formatId, r.w, r.h, per, grid, r.fit, r.borderless ? 1 : 0, dx, dy, scale, guides, r.at, r.at]
    );
    return r.id;
  }
  deleteProfile(id: string) {
    this.db.run('DELETE FROM print_profiles WHERE id = ?', [id]);
  }
  confirmProfile(id: string, at: string | null) {
    this.db.run('UPDATE print_profiles SET confirmed_at = ? WHERE id = ?', [at, id]);
  }
  hasConfirmedProfile(formatId: string): boolean {
    return !!this.db.get('SELECT 1 FROM print_profiles WHERE format_id = ? AND confirmed_at IS NOT NULL', [formatId]);
  }

  /* routes */
  routes(scope: string): Array<{ format_id: string; printer_id: string }> {
    return this.db.all('SELECT format_id, printer_id FROM print_routes WHERE scope = ?', [scope]);
  }
  setRoutes(scope: string, routes: Array<{ formatId: string; printerId: string }>) {
    this.db.run('DELETE FROM print_routes WHERE scope = ?', [scope]);
    for (const r of routes) this.db.run('INSERT INTO print_routes (scope, format_id, printer_id) VALUES (?, ?, ?)', [scope, r.formatId, r.printerId]);
  }

  /* jobs */
  private JOBS = `SELECT j.*, COALESCE(s.short_code, j.order_label) AS short_code, pr.display_name AS printer_name FROM print_jobs j
    LEFT JOIN sessions s ON s.id = j.session_id LEFT JOIN printers pr ON pr.id = j.printer_id`;
  jobs(limit: number): JobRow[] {
    return this.db.all<JobRow>(`${this.JOBS} ORDER BY j.created_at DESC LIMIT ?`, [limit]);
  }
  /** Print jobs of one event's sessions, newest first. */
  jobsForEvent(eventId: string, status: 'all' | 'waiting' | 'failed', limit: number, offset: number): { rows: JobRow[]; total: number } {
    const w = `WHERE s.event_id = ? AND s.is_demo = 0${status === 'waiting' ? " AND j.status IN ('pending', 'processing')" : status === 'failed' ? " AND j.status = 'failed'" : ''}`;
    return {
      rows: this.db.all<JobRow>(`${this.JOBS} ${w} ORDER BY j.created_at DESC LIMIT ? OFFSET ?`, [eventId, limit, offset]),
      total: Number(this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM print_jobs j JOIN sessions s ON s.id = j.session_id ${w}`, [eventId])?.n ?? 0)
    };
  }
  job(id: string): JobRow | undefined {
    return this.db.get<JobRow>(`${this.JOBS} WHERE j.id = ?`, [id]);
  }
  jobsForSession(sessionId: string): JobRow[] {
    return this.db.all<JobRow>(`${this.JOBS} WHERE j.session_id = ? ORDER BY j.created_at`, [sessionId]);
  }
  countJobsByStatus(status: string): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM print_jobs WHERE status = ?', [status])?.n ?? 0);
  }
  nextPending(): JobRow | undefined {
    return this.db.get<JobRow>(`${this.JOBS} WHERE j.status = 'pending' ORDER BY j.created_at LIMIT 1`);
  }
  insertJob(r: {
    id: string; sessionId: string | null; printerId: string; profileId: string | null; copies: number; sheets: number; reason: string; at: string;
    orderId?: string | null; orderLabel?: string | null; imagePath?: string | null;
  }) {
    this.db.run(
      `INSERT INTO print_jobs (id, session_id, status, copies, created_at, updated_at, printer_id, profile_id, sheets, reason, order_id, order_label, image_path)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.sessionId, r.copies, r.at, r.at, r.printerId, r.profileId, r.sheets, r.reason, r.orderId ?? null, r.orderLabel ?? null, r.imagePath ?? null]
    );
  }
  /** Sheets handed to a printer since a moment (what the booth sent; the printer does not report what came out). */
  sheetsSentSince(printerId: string, since: string): number {
    return Number(this.db.get<{ n: number }>("SELECT COALESCE(SUM(sheets), 0) AS n FROM print_jobs WHERE printer_id = ? AND status = 'completed' AND updated_at > ?", [printerId, since])?.n ?? 0);
  }
  jobsForOrder(orderId: string): JobRow[] {
    return this.db.all<JobRow>(`${this.JOBS} WHERE j.order_id = ? ORDER BY j.created_at`, [orderId]);
  }
  setJob(id: string, status: string, error: string | null, at: string, incAttempt = false) {
    this.db.run(`UPDATE print_jobs SET status = ?, error = ?, updated_at = ?${incAttempt ? ', attempts = attempts + 1' : ''} WHERE id = ?`, [status, error, at, id]);
  }
  /** Jobs left "processing" by a crash go back to the queue as failed, never silently reprinted. */
  failStuck(at: string) {
    this.db.run("UPDATE print_jobs SET status = 'failed', error = 'The app closed while printing. Check the printer, then retry.', updated_at = ? WHERE status = 'processing'", [at]);
  }
}
