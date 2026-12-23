import { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, session, shell, systemPreferences, type WebContents } from 'electron';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ConnectivityStatus } from '@shared/schemas/booth';
import { createContainer, type Container } from './services/container';
import { ASSET_PROTOCOL } from './services/assetService';
import { applyPendingRestore } from './services/backupService';
import { createHandlers } from './ipc/handlers';
import { dispatch, type WindowRole } from './ipc/router';
import type { DevicesInfo, DisplayInfo } from '@shared/schemas/session';
import { chooseAdminDisplay, chooseKioskDisplay } from './services/deviceService';
import { DirectTouch } from './touch/directTouch';
import type { PrintBackend } from './services/printService';
import type { SheetSpec, SystemPrinter } from '@shared/schemas/printing';
import { sheetHtml } from './printing/sheet';
import { readFileSync as readFile } from 'node:fs';

const isDev = process.env.SQC_DEV === '1';
/** Set at build time by scripts/build-main.mjs: git commit and date, so staff can see which version is installed. */
declare const __SQC_BUILD__: string;
const BUILD = typeof __SQC_BUILD__ === 'string' ? __SQC_BUILD__ : 'dev';
/**
 * Automated end-to-end tests cannot click native file dialogs. When SQC_E2E_DIALOG_DIR is set, file pickers
 * return the path in SQC_E2E_PICK_FILE and save dialogs write into that folder instead of opening.
 */
const e2eDialogDir = process.env.SQC_E2E_DIALOG_DIR;
const rendererUrl = process.env.SQC_RENDERER_URL;

// Allow a custom data folder (used by automated tests); defaults to the OS app-data folder.
if (process.env.SQC_USER_DATA) app.setPath('userData', process.env.SQC_USER_DATA);
app.setName('SiquiCrafts Photo Booth');

// Two copies of the booth would write to the same database. A second start only brings the first one forward.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();
app.on('second-instance', () => (kioskWindow ?? adminWindow)?.focus());

// Automated tests only: Chromium's built-in fake webcam (a moving test pattern) and auto-accepted camera prompt.
// Never set in normal use; the Devices page always reports what the real camera does.
if (process.env.SQC_E2E_FAKE_CAMERA === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

protocol.registerSchemesAsPrivileged([
  { scheme: ASSET_PROTOCOL, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let container: Container;
let adminWindow: BrowserWindow | null = null;
let kioskWindow: BrowserWindow | null = null;
let quitting = false;
let awake: number | null = null;

/** booth_state key: set while the customer screen is open, so it opens again by itself after a crash or power cut. */
const KIOSK_OPEN = 'kiosk_open';
/** Older than this, the operator probably started a new day and wants the dashboard first. */
const REOPEN_KIOSK_MS = 12 * 3_600_000;

/** Keeps the Mac and its screens awake while customers use the booth (also with the lid open and nobody touching). */
function keepAwake(on: boolean) {
  if (on && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on && awake !== null) {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
}

/** Loads a window again if its page crashes or freezes. Waits a little longer after each crash in a row. */
function recoverWindow(win: BrowserWindow, route: string, name: string) {
  let crashes = 0;
  let lastCrash = 0;
  let frozen: NodeJS.Timeout | null = null;
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit' || quitting) return;
    console.error(`[${name}] screen stopped: ${details.reason}`);
    crashes = Date.now() - lastCrash > 300_000 ? 1 : crashes + 1;
    lastCrash = Date.now();
    setTimeout(() => {
      if (!win.isDestroyed()) loadRoute(win, route);
    }, Math.min(30_000, 500 * 2 ** (crashes - 1)));
  });
  win.on('unresponsive', () => {
    frozen ??= setTimeout(() => {
      frozen = null;
      if (!win.isDestroyed()) win.webContents.forcefullyCrashRenderer();
    }, 15_000);
  });
  win.on('responsive', () => {
    if (frozen) clearTimeout(frozen);
    frozen = null;
  });
}

const connectivity: ConnectivityStatus = { online: false, checkedAt: new Date().toISOString(), method: 'not checked yet' };
async function checkConnectivity() {
  // net.isOnline() only reports whether a network adapter is up; a lightweight HEAD request confirms real internet.
  let online = net.isOnline();
  let method = 'network adapter';
  if (online) {
    try {
      const res = await net.fetch('https://www.gstatic.com/generate_204', { method: 'HEAD', signal: AbortSignal.timeout(4000) });
      online = res.status === 204 || res.ok;
      method = 'internet check';
    } catch {
      online = false;
      method = 'internet check failed';
    }
  }
  Object.assign(connectivity, { online, method, checkedAt: new Date().toISOString() });
}

function loadRoute(win: BrowserWindow, route: string) {
  if (rendererUrl) void win.loadURL(`${rendererUrl}#${route}`);
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: route });
}

const webPreferences = () => ({
  preload: join(__dirname, '../preload/preload.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  spellcheck: false
});

function hardenWebContents(wc: WebContents) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => {
    const allowed = rendererUrl ? url.startsWith(rendererUrl) : url.startsWith('file://');
    if (!allowed) e.preventDefault();
  });
}

function createAdminWindow() {
  adminWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'SiquiCrafts Photo Booth — Admin',
    backgroundColor: '#FFF9F0',
    show: false,
    webPreferences: webPreferences()
  });
  hardenWebContents(adminWindow.webContents);
  adminWindow.once('ready-to-show', () => {
    if (!kioskWindow) adminWindow?.show();
  });
  // While the booth screen is open the admin can't be opened again, so its close button does nothing.
  adminWindow.on('close', (e) => {
    if (kioskWindow && !quitting) e.preventDefault();
  });
  adminWindow.on('closed', () => {
    adminWindow = null;
    if (!kioskWindow) app.quit();
  });
  recoverWindow(adminWindow, '/', 'admin');
  loadRoute(adminWindow, '/');
}

function showAdmin() {
  if (adminWindow?.isMinimized()) adminWindow.restore();
  adminWindow?.show();
}

/** With a second screen the admin stays open beside the booth screen; with one screen it hides behind it. */
function placeAdmin(kioskDisplayId: number) {
  if (!adminWindow) return;
  const id = chooseAdminDisplay(listDisplays(), kioskDisplayId, container.settings.get('hardware').kioskDisplay);
  const display = screen.getAllDisplays().find((d) => d.id === id);
  if (!display) return adminWindow.hide();
  if (screen.getDisplayMatching(adminWindow.getBounds()).id === kioskDisplayId) {
    if (adminWindow.isFullScreen()) adminWindow.setFullScreen(false);
    const { x, y, width, height } = display.workArea;
    adminWindow.setBounds({ x, y, width: Math.min(1440, width), height: Math.min(900, height) });
  }
  if (adminWindow.isMinimized()) adminWindow.restore();
  // Without taking the focus from the booth screen.
  adminWindow.showInactive();
}

/** A screen was plugged in or out while the booth is open. macOS moves the windows first, so look a moment later. */
let screensTimer: NodeJS.Timeout | null = null;
function screensChanged() {
  if (screensTimer) clearTimeout(screensTimer);
  screensTimer = setTimeout(() => {
    if (kioskWindow && !kioskWindow.isDestroyed()) placeAdmin(screen.getDisplayMatching(kioskWindow.getBounds()).id);
    notifyStateChanged();
  }, 2000);
}

function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d) => ({
    id: d.id,
    label: d.label || (d.internal ? 'Built-in display' : 'External display'),
    width: d.size.width,
    height: d.size.height,
    scaleFactor: d.scaleFactor,
    internal: !!d.internal,
    primary: d.id === primaryId,
    touch: d.touchSupport
  }));
}

function cameraAccess(): DevicesInfo['cameraAccess'] {
  // Only macOS (and Windows privacy settings) gate camera access per app; Electron reports it on macOS.
  if (process.platform !== 'darwin') return 'not-required';
  const s = systemPreferences.getMediaAccessStatus('camera');
  return s === 'granted' || s === 'denied' || s === 'restricted' || s === 'not-determined' ? s : 'not-determined';
}

/* ---------- Booth key storage ---------- */
/** The cloud booth key is encrypted with the macOS Keychain through Electron safeStorage. */
function secretBox() {
  const fail = (m: string): never => {
    throw new Error(m);
  };
  // Automated tests on Linux have no keychain; they use a clearly marked test-only encoding.
  const testOnly = !!e2eDialogDir && process.env.SQC_E2E_CLOUD === '1' && !safeStorage.isEncryptionAvailable();
  return {
    available: () => testOnly || safeStorage.isEncryptionAvailable(),
    encrypt: (plain: string) => (testOnly ? `e2e:${Buffer.from(plain).toString('base64')}` : safeStorage.encryptString(plain).toString('base64')),
    decrypt: (cipher: string) =>
      cipher.startsWith('e2e:') ? (testOnly ? Buffer.from(cipher.slice(4), 'base64').toString() : fail('test-only key')) : safeStorage.decryptString(Buffer.from(cipher, 'base64'))
  };
}

/* ---------- Printing through the operating system ---------- */
async function listSystemPrinters(): Promise<SystemPrinter[]> {
  if (e2eDialogDir && process.env.SQC_E2E_PRINT_LOG) {
    // Tests only: one stand-in printer whose "prints" are written to the test folder as JSON.
    return [{ name: 'E2E_TEST_PRINTER', displayName: 'Test printer (automated tests)', description: 'EPSON L8050 Series', isDefault: true, status: '' }];
  }
  const wc = adminWindow?.webContents ?? kioskWindow?.webContents;
  if (!wc) return [];
  const list = await wc.getPrintersAsync();
  return list.map((p) => {
    const x = p as typeof p & { isDefault?: boolean; options?: Record<string, string> };
    return {
      name: p.name,
      displayName: p.displayName || p.name,
      description: p.description || x.options?.['printer-make-and-model'] || '',
      isDefault: !!x.isDefault,
      status: x.options?.['printer-state-reasons'] ?? ''
    };
  });
}

/** Renders one sheet offscreen and sends it to the printer without a dialog. */
function printSheet(spec: SheetSpec): Promise<void> {
  if (e2eDialogDir && process.env.SQC_E2E_PRINT_LOG) {
    // Tests only: record what would be printed instead of using a real printer.
    writeFileSync(join(e2eDialogDir, `print-${Date.now()}.json`), JSON.stringify(spec));
    return Promise.resolve();
  }
  const data = spec.test || !spec.imagePath ? null : `data:image/png;base64,${readFile(spec.imagePath).toString('base64')}`;
  // The page goes through a temporary file: a real print embeds the whole PNG, which is too long for a data: URL
  // (Chromium caps URLs at 2 MB and refuses them with ERR_INVALID_URL).
  const dir = mkdtempSync(join(tmpdir(), 'sqc-print-'));
  const page = join(dir, 'sheet.html');
  writeFileSync(page, sheetHtml(spec, data));
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, contextIsolation: true } });
  return new Promise<void>((resolve, reject) => {
    const done = (err?: string) => {
      if (!win.isDestroyed()) win.destroy();
      rmSync(dir, { recursive: true, force: true });
      if (err) reject(new Error(err));
      else resolve();
    };
    win.webContents.once('did-fail-load', (_e, _c, desc) => done(`Could not prepare the print: ${desc}`));
    win.webContents.once('did-finish-load', () => {
      win.webContents.print(
        {
          silent: true,
          deviceName: spec.printerSystemName,
          printBackground: true,
          margins: { marginType: 'none' },
          pageSize: { width: Math.round(spec.paperWidthMm * 1000), height: Math.round(spec.paperHeightMm * 1000) },
          copies: spec.copies,
          color: true
        },
        (ok, reason) => done(ok ? undefined : reason || 'The printer did not accept the job')
      );
    });
    void win.loadFile(page);
  });
}

const printBackend: PrintBackend = { list: listSystemPrinters, print: printSheet };

function launchKiosk(): boolean {
  if (kioskWindow) {
    kioskWindow.focus();
    return true;
  }
  // The OS-level kiosk lock (on macOS it blocks Cmd+Tab and Force Quit) only applies in the installed app. Running from
  // source (`npm start`) keeps a plain fullscreen window so the developer can always switch back to Terminal.
  const lock = container.settings.get('kiosk').lockKioskWindow && !isDev && app.isPackaged;
  const target = chooseKioskDisplay(listDisplays(), container.settings.get('hardware').kioskDisplay);
  const display = screen.getAllDisplays().find((d) => d.id === target.displayId) ?? screen.getPrimaryDisplay();
  kioskWindow = new BrowserWindow({
    fullscreen: !isDev || process.env.SQC_KIOSK_FULLSCREEN === '1',
    kiosk: lock,
    x: display.bounds.x + Math.max(0, Math.round((display.bounds.width - 1280) / 2)),
    y: display.bounds.y + Math.max(0, Math.round((display.bounds.height - 800) / 2)),
    width: Math.min(1280, display.bounds.width),
    height: Math.min(800, display.bounds.height),
    autoHideMenuBar: true,
    // On a Mac, the first tap on a window that isn't in front only brings it forward. With the admin in use on the other
    // screen, that would swallow the guest's tap.
    acceptFirstMouse: true,
    title: 'SiquiCrafts Photo Booth',
    backgroundColor: '#FFF9F0',
    webPreferences: webPreferences()
  });
  hardenWebContents(kioskWindow.webContents);
  kioskWindow.on('closed', () => {
    kioskWindow = null;
    keepAwake(false);
    if (quitting) return;
    container.repos.boothState.remove(KIOSK_OPEN);
    showAdmin();
    notifyStateChanged();
  });
  recoverWindow(kioskWindow, '/kiosk', 'kiosk');
  loadRoute(kioskWindow, '/kiosk');
  keepAwake(true);
  container.repos.boothState.set(KIOSK_OPEN, { at: new Date().toISOString() });
  placeAdmin(display.id);
  notifyStateChanged();
  return true;
}

function closeKiosk() {
  kioskWindow?.close();
}

/** Reads the touchscreen for the booth window. Built by scripts/package-mac.mjs; tests use a stand-in that prints touches. */
const touchReader = process.env.SQC_E2E_TOUCH_READER ?? (app.isPackaged ? join(process.resourcesPath, 'touch-reader') : join(__dirname, '../../out/touch-reader'));
const touchSupported = process.platform === 'darwin' || !!process.env.SQC_E2E_TOUCH_READER;
const directTouch = new DirectTouch(touchReader, () => notifyStateChanged());

function notifyStateChanged() {
  directTouch.use(touchSupported && kioskWindow && container.settings.get('hardware').directTouch ? kioskWindow.webContents : null);
  for (const w of [adminWindow, kioskWindow]) w?.webContents.send('sqc:state-changed');
  applyOpenAtLogin();
}

/** "Open when the Mac starts" (Settings, Customer screen). Only the installed app can register itself as a login item. */
function applyOpenAtLogin() {
  if (!app.isPackaged || process.platform !== 'darwin' || !container) return;
  try {
    const want = container.settings.get('kiosk').openAtLogin;
    if (app.getLoginItemSettings().openAtLogin !== want) app.setLoginItemSettings({ openAtLogin: want });
  } catch (e) {
    console.error('Could not change the login item', e);
  }
}

function roleOf(sender: WebContents): WindowRole {
  if (adminWindow && sender.id === adminWindow.webContents.id) return 'admin';
  if (kioskWindow && sender.id === kioskWindow.webContents.id) return 'kiosk';
  return 'unknown';
}

app.whenReady().then(async () => {
  if (!isFirstInstance) return;
  const dataDir = app.getPath('userData');
  mkdirSync(dataDir, { recursive: true });
  applyPendingRestore(dataDir);
  container = createContainer({
    databaseFile: join(dataDir, 'siquicrafts-booth.sqlite'),
    dataDir,
    isKioskOpen: () => !!kioskWindow,
    connectivity: () => ({ ...connectivity }),
    secretBox: secretBox(),
    fetch: (url, init) => net.fetch(url, init)
  });

  // Camera only, and only for our own windows. Microphone, location, notifications etc. are always refused.
  const ours = (wc: WebContents | null) => !!wc && (wc.id === adminWindow?.webContents.id || wc.id === kioskWindow?.webContents.id);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const media = details as { mediaTypes?: string[] };
    callback(permission === 'media' && ours(wc) && (media.mediaTypes ?? []).every((t) => t === 'video'));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && ours(wc));

  // Purge photos past the local retention period, and unfinished sessions nobody came back to. Every 10 minutes.
  const purge = () => {
    try {
      container.sessions.purge();
    } catch (e) {
      console.error('Photo retention cleanup failed', e);
    }
  };
  purge();
  setInterval(purge, 10 * 60_000).unref();
  applyOpenAtLogin();
  container.printing.attach(printBackend, () => notifyStateChanged());

  // QR delivery: upload waiting photos every minute (they wait safely while offline); check cloud storage use hourly.
  container.delivery.attach(() => notifyStateChanged());
  void container.delivery.kick();
  setInterval(() => void container.delivery.kick(), 60_000).unref();
  void container.sales.kick();
  setInterval(() => void container.sales.kick(), 60_000).unref();
  // Backup: once a day, whenever the chosen drive is connected.
  container.backup.attach(() => notifyStateChanged());
  setTimeout(() => void container.backup.runIfDue(), 60_000).unref();
  setInterval(() => void container.backup.runIfDue(), 10 * 60_000).unref();
  void container.delivery.refreshUsage();
  setInterval(() => void container.delivery.refreshUsage(), 3_600_000).unref();

  protocol.handle(ASSET_PROTOCOL, async (req) => {
    const url = new URL(req.url);
    const id = url.pathname.replace(/^\//, '');
    const found = url.hostname === 'session' ? container.sessions.resolveFile(id) : container.assets.resolvePath(id);
    if (!found) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(found.path).toString());
    return new Response(res.body, { headers: { 'content-type': found.mime, 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
  });

  const handlers = createHandlers(container, {
    directTouch: () => ({ supported: touchSupported, status: directTouch.status }),
    openTouchPermission: () => void shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'),
    launchKiosk,
    closeKiosk,
    notifyStateChanged,
    openPath: (p) => void shell.openPath(p),
    pickImageFile: async () => {
      if (e2eDialogDir) return process.env.SQC_E2E_PICK_FILE ?? null;
      const opts = {
        title: 'Import artwork',
        properties: ['openFile' as const],
        filters: [{ name: 'Images (PNG, JPEG)', extensions: ['png', 'jpg', 'jpeg'] }]
      };
      const r = adminWindow ? await dialog.showOpenDialog(adminWindow, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    pickImageFiles: async () => {
      if (e2eDialogDir) return process.env.SQC_E2E_PICK_STICKERS ? process.env.SQC_E2E_PICK_STICKERS.split('|') : [];
      const opts = {
        title: 'Add stickers (PNG with transparent background)',
        properties: ['openFile' as const, 'multiSelections' as const],
        filters: [{ name: 'PNG images', extensions: ['png'] }]
      };
      const r = adminWindow ? await dialog.showOpenDialog(adminWindow, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? [] : r.filePaths.slice(0, 60);
    },
    pickFolder: async (title) => {
      if (e2eDialogDir) return process.env.SQC_E2E_PICK_FOLDER ?? null;
      const opts = { title, message: title, properties: ['openDirectory' as const, 'createDirectory' as const] };
      const r = adminWindow ? await dialog.showOpenDialog(adminWindow, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    onBattery: () => powerMonitor.isOnBatteryPower(),
    restart: () => {
      if (!e2eDialogDir) app.relaunch(); // tests start it again themselves
      app.quit();
    },
    pickTemplateFile: async () => {
      if (e2eDialogDir) return process.env.SQC_E2E_PICK_TEMPLATE ?? null;
      const opts = { title: 'Import template', properties: ['openFile' as const], filters: [{ name: 'SiquiCrafts template', extensions: ['json'] }] };
      const r = adminWindow ? await dialog.showOpenDialog(adminWindow, opts) : await dialog.showOpenDialog(opts);
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    saveFile: async (defaultName, filters, data) => {
      if (e2eDialogDir) {
        writeFileSync(join(e2eDialogDir, defaultName), data);
        return true;
      }
      const opts = { title: 'Save', defaultPath: join(app.getPath('documents'), defaultName), filters };
      const r = adminWindow ? await dialog.showSaveDialog(adminWindow, opts) : await dialog.showSaveDialog(opts);
      if (r.canceled || !r.filePath) return false;
      writeFileSync(r.filePath, data);
      return true;
    },
    displays: listDisplays,
    cameraAccess,
    requestCameraAccess: async () => (process.platform === 'darwin' ? systemPreferences.askForMediaAccess('camera') : true),
    appInfo: () => ({
      appVersion: app.getVersion(),
      build: BUILD,
      installed: app.isPackaged,
      dataDirectory: dataDir,
      platform: `${process.platform} ${process.arch}`,
      electron: process.versions.electron
    })
  });

  ipcMain.handle('sqc:invoke', (event, channel: unknown, input: unknown) =>
    dispatch(String(channel), input, roleOf(event.sender), container.auth, handlers)
  );

  screen.on('display-added', screensChanged);
  screen.on('display-removed', screensChanged);

  await checkConnectivity();
  setInterval(() => void checkConnectivity(), 30_000).unref();
  createAdminWindow();
  // The customer screen was open when the booth stopped without being closed: open it again.
  const open = container.repos.boothState.get<{ at: string }>(KIOSK_OPEN);
  if (open && Date.now() - Date.parse(open.at) < REOPEN_KIOSK_MS && container.auth.state().setupComplete) launchKiosk();
  else if (open) container.repos.boothState.remove(KIOSK_OPEN);
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  // A normal quit means the operator is done; only a crash or power cut reopens the customer screen.
  if (!quitting) container?.repos.boothState.remove(KIOSK_OPEN);
  quitting = true;
});
app.on('will-quit', () => {
  directTouch.use(null);
  container?.db.close();
});
