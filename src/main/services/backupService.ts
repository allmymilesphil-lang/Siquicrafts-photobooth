import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { BackupOptions, BackupPreview, BackupStatus } from '@shared/schemas/backup';
import { AppError } from '@shared/util/result';
import { MIGRATIONS } from '../db/migrations';
import type { Actor, Repos } from './context';
import type { SettingsService } from './settingsService';

/** Everything the booth writes goes in this folder on the drive; nothing else on the drive is touched. */
const ROOT = 'SiquiCrafts Booth Backup';
const MANIFEST = 'backup.json';
const STATE = 'backup';
const KEEP = 7;
const DAILY_MS = 20 * 3_600_000;
/** After a failed automatic backup, wait this long before trying again. */
const RETRY_MS = 60 * 60_000;
export const DB_FILE = 'siquicrafts-booth.sqlite';
const STAGING = 'restore-staging';
const MARKER = 'restore-ready.json';

interface SavedState extends BackupOptions {
  folder: string;
  lastBackupAt: string | null;
  lastBytes: number | null;
  lastError: string | null;
  lastTryAt: string | null;
}

const manifestSchema = z.object({
  app: z.literal('siquicrafts-photobooth'),
  boothId: z.string(),
  boothName: z.string(),
  createdAt: z.string(),
  schemaVersion: z.number().int(),
  database: z.string().regex(/^booth-[0-9-]+\.sqlite$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  photos: z.boolean()
});
type Manifest = z.infer<typeof manifestSchema>;

/**
 * Copies the booth's data to a USB drive or folder, and brings it back.
 *
 *   <folder>/SiquiCrafts Booth Backup/<booth id>/
 *     backup.json      which database is the newest complete one
 *     database/        the last seven copies
 *     assets/          artwork and stickers
 *     sessions/        guest photos (only when the owner turns them on)
 *
 * Photos deleted on the booth are also removed from the backup the next time it runs.
 */
export class BackupService {
  private running = false;
  private checked = new Map<string, string>();
  private changed: () => void = () => {};

  constructor(private repos: Repos, private settings: SettingsService, private boothId: string, private dataDir: string) {
    // Working copies left behind when the booth stopped during a backup.
    for (const f of readdirSync(dataDir)) if (/^backup-[0-9a-f-]{36}\.sqlite/.test(f)) rmSync(join(dataDir, f), { force: true });
  }

  attach(changed: () => void): void {
    this.changed = changed;
  }

  status(): BackupStatus {
    const s = this.saved();
    if (!s) return { folder: null, reachable: false, sameDisk: false, running: false, automatic: true, includePhotos: false, lastBackupAt: null, lastBytes: null, lastError: null };
    const reachable = isDir(s.folder);
    return {
      folder: s.folder,
      reachable,
      sameDisk: reachable && statSync(s.folder).dev === statSync(this.dataDir).dev,
      running: this.running,
      automatic: s.automatic,
      includePhotos: s.includePhotos,
      lastBackupAt: s.lastBackupAt,
      lastBytes: s.lastBytes,
      lastError: s.lastError
    };
  }

  /** `folder` comes from the system's folder dialog. */
  chooseFolder(folder: string, actor: Actor): BackupStatus {
    if (!isDir(folder)) throw new AppError('NOT_FOUND', 'That folder could not be opened');
    if (join(folder, '/').startsWith(join(this.dataDir, '/'))) throw new AppError('VALIDATION', "Choose a folder outside the booth's own data folder");
    const s = this.saved();
    this.save({ folder, automatic: s?.automatic ?? true, includePhotos: s?.includePhotos ?? false, lastBackupAt: null, lastBytes: null, lastError: null, lastTryAt: null });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'backup.choose_folder', entityType: 'settings', entityId: 'backup' });
    return this.status();
  }

  setOptions(o: BackupOptions, actor: Actor): BackupStatus {
    const s = this.saved();
    if (!s) throw new AppError('CONFLICT', 'Choose a backup folder first');
    this.save({ ...s, ...o });
    this.repos.audit.record({ actorUserId: actor.userId, action: 'backup.options', entityType: 'settings', entityId: 'backup', details: { ...o } });
    return this.status();
  }

  /** Runs the daily backup when it is due and the drive is connected. Safe to call often. */
  async runIfDue(now = Date.now()): Promise<void> {
    const s = this.saved();
    if (!s?.automatic || this.running || !isDir(s.folder)) return;
    if (s.lastBackupAt && now - Date.parse(s.lastBackupAt) < DAILY_MS) return;
    if (s.lastError && s.lastTryAt && now - Date.parse(s.lastTryAt) < RETRY_MS) return;
    await this.run({ userId: null }).catch(() => {});
  }

  async run(actor: Actor): Promise<BackupStatus> {
    const s = this.saved();
    if (!s) throw new AppError('CONFLICT', 'Choose a backup folder first');
    if (this.running) throw new AppError('CONFLICT', 'A backup is already running');
    // Never create the drive's folder: on a Mac that would quietly write to the internal disk instead.
    if (!isDir(s.folder)) throw new AppError('NOT_AVAILABLE', 'The backup drive is not connected');
    this.running = true;
    this.changed();
    const at = new Date().toISOString();
    try {
      const bytes = await this.copyAll(s, at);
      this.save({ ...this.saved()!, lastBackupAt: at, lastBytes: bytes, lastError: null, lastTryAt: at });
      this.repos.audit.record({ actorUserId: actor.userId, action: 'backup.done', entityType: 'settings', entityId: 'backup', details: { bytes } });
    } catch (e) {
      console.error('Backup failed', e);
      const message = reason(e);
      this.save({ ...this.saved()!, lastError: message, lastTryAt: at });
      throw new AppError('NOT_AVAILABLE', message);
    } finally {
      this.running = false;
      this.changed();
    }
    return this.status();
  }

  private async copyAll(s: SavedState, at: string): Promise<number> {
    const target = join(s.folder, ROOT, this.boothId);
    const tmp = join(this.dataDir, `backup-${randomUUID()}.sqlite`);
    try {
      // A consistent copy of the live database, checked before it goes to the drive.
      this.repos.db.run('VACUUM INTO ?', [tmp]);
      checkDatabase(tmp);
      const dbSize = (await stat(tmp)).size;

      const files = await listFiles(join(this.dataDir, 'assets'), 'assets');
      if (s.includePhotos) for (const dir of this.finishedSessions()) files.push(...(await listFiles(join(this.dataDir, 'sessions', dir), join('sessions', dir))));
      const missing: typeof files = [];
      for (const f of files) {
        const have = await stat(join(target, f.rel)).catch(() => null);
        if (have?.size !== f.size) missing.push(f);
      }
      const need = dbSize + missing.reduce((n, f) => n + f.size, 0);
      const disk = await statfs(s.folder);
      if (disk.bavail * disk.bsize < need * 1.1) throw new AppError('NOT_AVAILABLE', 'There is not enough free space on the backup drive');

      await mkdir(join(target, 'database'), { recursive: true });
      for (const f of missing) await copyDurable(f.path, join(target, f.rel));
      const name = `booth-${at.replace(/\D/g, '-').replace(/-+$/, '')}.sqlite`;
      const sha256 = await hashFile(tmp);
      await copyDurable(tmp, join(target, 'database', name));
      if ((await hashFile(join(target, 'database', name))) !== sha256) throw new AppError('NOT_AVAILABLE', 'The copy on the drive does not match. Try another drive.');

      // Written last: a backup that was cut short is never taken for a complete one.
      const manifest: Manifest = {
        app: 'siquicrafts-photobooth',
        boothId: this.boothId,
        boothName: this.settings.get('booth').boothName,
        createdAt: at,
        schemaVersion: MIGRATIONS.at(-1)!.version,
        database: name,
        sha256,
        photos: s.includePhotos
      };
      await writeText(join(target, MANIFEST), JSON.stringify(manifest, null, 2));

      const old = (await readdir(join(target, 'database'))).filter((f) => /^booth-[0-9-]+\.sqlite$/.test(f)).sort().slice(0, -KEEP);
      for (const f of old) await rm(join(target, 'database', f), { force: true });
      await this.removeDeletedPhotos(join(target, 'sessions'), s.includePhotos);
      return need;
    } finally {
      await rm(tmp, { force: true });
    }
  }

  /** Folders (month/session id) of finished sessions whose photos are still on the booth. */
  private finishedSessions(): string[] {
    return this.repos.db
      .all<{ id: string; started_at: string }>("SELECT id, started_at FROM sessions WHERE status = 'completed' AND photos_deleted_at IS NULL")
      .map((r) => join(r.started_at.slice(0, 7), r.id));
  }

  private async removeDeletedPhotos(dir: string, keepPhotos: boolean): Promise<void> {
    if (!keepPhotos) return rm(dir, { recursive: true, force: true });
    const keep = new Set(this.finishedSessions());
    for (const month of await readdir(dir).catch(() => [])) {
      for (const id of await readdir(join(dir, month)).catch(() => [])) {
        if (!keep.has(join(month, id))) await rm(join(dir, month, id), { recursive: true, force: true });
      }
    }
  }

  /* ---------------- Restore ---------------- */

  /** Checks a chosen backup folder and says what is in it. Nothing changes yet. */
  async inspect(folder: string): Promise<BackupPreview> {
    const dir = findBackup(folder, this.boothId);
    if (!dir) throw new AppError('NOT_FOUND', 'No booth backup was found in that folder');
    const m = readManifest(dir)!;
    if (m.schemaVersion > MIGRATIONS.at(-1)!.version) throw new AppError('CONFLICT', 'This backup was made by a newer version of the booth. Update the booth app first.');
    const file = join(dir, 'database', m.database);
    if (!existsSync(file) || (await hashFile(file)) !== m.sha256) throw new AppError('CONFLICT', 'This backup is damaged and cannot be used');
    const counts = checkDatabase(file);
    const token = randomUUID();
    this.checked = new Map([[token, dir]]);
    return { token, createdAt: m.createdAt, boothName: m.boothName, sameBooth: m.boothId === this.boothId, hasPhotos: m.photos, ...counts };
  }

  /** Copies the checked backup next to the live data. It takes its place when the app starts again. */
  async prepareRestore(token: string, actor: Actor): Promise<void> {
    const dir = this.checked.get(token);
    const m = dir ? readManifest(dir) : null;
    if (!dir || !m) throw new AppError('NOT_FOUND', 'Choose the backup folder again');
    if (this.running) throw new AppError('CONFLICT', 'Wait for the running backup to finish');
    this.running = true;
    const staging = join(this.dataDir, STAGING);
    try {
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });
      await copyDurable(join(dir, 'database', m.database), join(staging, DB_FILE));
      if ((await hashFile(join(staging, DB_FILE))) !== m.sha256) throw new AppError('CONFLICT', 'This backup is damaged and cannot be used');
      for (const part of m.photos ? ['assets', 'sessions'] : ['assets']) {
        for (const f of await listFiles(join(dir, part), part)) await copyDurable(f.path, join(staging, f.rel));
      }
      this.repos.audit.record({ actorUserId: actor.userId, action: 'backup.restore', entityType: 'settings', entityId: 'backup', details: { from: m.createdAt } });
      const aside = `before-restore-${new Date().toISOString().slice(0, 19).replace(/\D/g, '-')}`;
      await writeText(join(staging, MARKER), JSON.stringify({ aside }));
    } catch (e) {
      await rm(staging, { recursive: true, force: true });
      throw e instanceof AppError ? e : new AppError('NOT_AVAILABLE', reason(e));
    } finally {
      this.running = false;
    }
  }

  private saved(): SavedState | null {
    return this.repos.boothState.get<SavedState>(STATE);
  }
  private save(s: SavedState): void {
    this.repos.boothState.set(STATE, s);
  }
}

/**
 * Puts a prepared restore in place. Runs at start-up before the database is opened. The data it replaces is kept in a
 * "before-restore-…" folder. Can be cut short and run again: every step checks what is already done.
 */
export function applyPendingRestore(dataDir: string): boolean {
  const staging = join(dataDir, STAGING);
  const marker = join(staging, MARKER);
  if (!existsSync(marker)) {
    rmSync(staging, { recursive: true, force: true }); // left from a copy that never finished
    return false;
  }
  const { aside } = z.object({ aside: z.string().regex(/^before-restore-[0-9-]+$/) }).parse(JSON.parse(readFileSync(marker, 'utf8')));
  const old = join(dataDir, aside);
  mkdirSync(old, { recursive: true });
  const swap = (name: string) => {
    if (existsSync(join(staging, name)) || !existsSync(join(old, name))) {
      if (existsSync(join(dataDir, name)) && !existsSync(join(old, name))) renameSync(join(dataDir, name), join(old, name));
      if (existsSync(join(staging, name))) renameSync(join(staging, name), join(dataDir, name));
    }
  };
  // The write-ahead log belongs to the old database: move it away first, so it is never read with the restored one.
  for (const f of [`${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
    if (existsSync(join(staging, DB_FILE)) && existsSync(join(dataDir, f)) && !existsSync(join(old, f))) renameSync(join(dataDir, f), join(old, f));
  }
  swap(DB_FILE);
  swap('assets');
  swap('sessions');
  matchPhotos(dataDir, old);
  rmSync(staging, { recursive: true, force: true });
  return true;
}

/** A backup without photos: take the photos still on this Mac, and mark the rest as no longer here. */
function matchPhotos(dataDir: string, old: string): void {
  const db = new DatabaseSync(join(dataDir, DB_FILE));
  try {
    const rows = db.prepare('SELECT id, started_at FROM sessions WHERE photos_deleted_at IS NULL').all() as Array<{ id: string; started_at: string }>;
    // The customer screen may have been open when the backup was made; start on the dashboard instead.
    db.exec("DELETE FROM booth_state WHERE key = 'kiosk_open'");
    for (const r of rows) {
      const rel = join('sessions', r.started_at.slice(0, 7), r.id);
      if (existsSync(join(dataDir, rel))) continue;
      if (existsSync(join(old, rel))) {
        mkdirSync(dirname(join(dataDir, rel)), { recursive: true });
        renameSync(join(old, rel), join(dataDir, rel));
        continue;
      }
      db.prepare('DELETE FROM session_files WHERE session_id = ?').run(r.id);
      db.prepare('UPDATE sessions SET photos_deleted_at = ? WHERE id = ?').run(new Date().toISOString(), r.id);
    }
  } finally {
    db.close();
  }
}

/* ---------------- helpers ---------------- */

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readManifest(dir: string): Manifest | null {
  try {
    return manifestSchema.parse(JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')));
  } catch {
    return null;
  }
}

/** Accepts the drive, the backup folder or one booth's folder. Prefers this booth, then the newest. */
function findBackup(folder: string, boothId: string): string | null {
  const roots = [folder, join(folder, ROOT)];
  const dirs = roots.flatMap((r) => [r, ...(isDir(r) ? readdirSync(r, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(r, d.name)) : [])]);
  const found = dirs.flatMap((dir) => {
    const m = readManifest(dir);
    return m ? [{ dir, m }] : [];
  });
  found.sort((a, b) => Number(b.m.boothId === boothId) - Number(a.m.boothId === boothId) || b.m.createdAt.localeCompare(a.m.createdAt));
  return found[0]?.dir ?? null;
}

/** Throws when the file is not a healthy booth database. */
function checkDatabase(file: string): { events: number; templates: number; completedSessions: number } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const ok = db.prepare('PRAGMA quick_check').get() as { quick_check: string };
    if (ok.quick_check !== 'ok') throw new AppError('CONFLICT', 'This backup is damaged and cannot be used');
    const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);
    return {
      events: count('SELECT COUNT(*) AS n FROM events'),
      templates: count('SELECT COUNT(*) AS n FROM templates'),
      completedSessions: count("SELECT COUNT(*) AS n FROM sessions WHERE status = 'completed'")
    };
  } finally {
    db.close();
  }
}

/** Ordinary files under a folder. Links and hidden files (macOS adds "._" files on USB drives) are skipped. */
async function listFiles(dir: string, rel: string): Promise<Array<{ path: string; rel: string; size: number }>> {
  const out: Array<{ path: string; rel: string; size: number }> = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.') || e.name.endsWith('.part')) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(path, join(rel, e.name))));
    else if (e.isFile()) out.push({ path, rel: join(rel, e.name), size: (await stat(path)).size });
  }
  return out;
}

async function flush(path: string): Promise<void> {
  const f = await open(path, 'r+');
  try {
    await f.sync();
  } finally {
    await f.close();
  }
}

async function copyDurable(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, `${to}.part`);
  await flush(`${to}.part`);
  await rename(`${to}.part`, to);
}

async function writeText(path: string, text: string): Promise<void> {
  writeFileSync(`${path}.part`, text);
  await flush(`${path}.part`);
  await rename(`${path}.part`, path);
}

async function hashFile(path: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest('hex');
}

function reason(e: unknown): string {
  if (e instanceof AppError) return e.message;
  const code = (e as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') return 'There is not enough free space on the backup drive';
  if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') return 'The booth is not allowed to write to that drive. It may be locked or in a format the Mac can only read.';
  return 'The backup could not finish. Check that the drive is still connected.';
}
