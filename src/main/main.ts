import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell, type WebContents } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ConnectivityStatus } from '@shared/schemas/booth';
import { createContainer, type Container } from './services/container';
import { ASSET_PROTOCOL } from './services/assetService';
import { createHandlers } from './ipc/handlers';
import { dispatch, type WindowRole } from './ipc/router';

const isDev = process.env.SQC_DEV === '1';
/**
 * Automated end-to-end tests cannot click native file dialogs. When SQC_E2E_DIALOG_DIR is set, file pickers
 * return the path in SQC_E2E_PICK_FILE and save dialogs write into that folder instead of opening.
 */
const e2eDialogDir = process.env.SQC_E2E_DIALOG_DIR;
const rendererUrl = process.env.SQC_RENDERER_URL;

// Allow a custom data folder (used by automated tests); defaults to the OS app-data folder.
if (process.env.SQC_USER_DATA) app.setPath('userData', process.env.SQC_USER_DATA);
app.setName('SiquiCrafts Photo Booth');

protocol.registerSchemesAsPrivileged([
  { scheme: ASSET_PROTOCOL, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let container: Container;
let adminWindow: BrowserWindow | null = null;
let kioskWindow: BrowserWindow | null = null;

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
  adminWindow.once('ready-to-show', () => adminWindow?.show());
  adminWindow.on('closed', () => {
    adminWindow = null;
    if (!kioskWindow) app.quit();
  });
  loadRoute(adminWindow, '/');
}

function launchKiosk(): boolean {
  if (kioskWindow) {
    kioskWindow.focus();
    return true;
  }
  const lock = container.settings.get('kiosk').lockKioskWindow && !isDev;
  kioskWindow = new BrowserWindow({
    fullscreen: !isDev || process.env.SQC_KIOSK_FULLSCREEN === '1',
    kiosk: lock,
    width: 1280,
    height: 800,
    autoHideMenuBar: true,
    title: 'SiquiCrafts Photo Booth',
    backgroundColor: '#FFF9F0',
    webPreferences: webPreferences()
  });
  hardenWebContents(kioskWindow.webContents);
  kioskWindow.on('closed', () => {
    kioskWindow = null;
    adminWindow?.show();
    notifyStateChanged();
  });
  loadRoute(kioskWindow, '/kiosk');
  adminWindow?.hide();
  notifyStateChanged();
  return true;
}

function closeKiosk() {
  kioskWindow?.close();
}

function notifyStateChanged() {
  for (const w of [adminWindow, kioskWindow]) w?.webContents.send('sqc:state-changed');
}

function roleOf(sender: WebContents): WindowRole {
  if (adminWindow && sender.id === adminWindow.webContents.id) return 'admin';
  if (kioskWindow && sender.id === kioskWindow.webContents.id) return 'kiosk';
  return 'unknown';
}

app.whenReady().then(async () => {
  const dataDir = app.getPath('userData');
  mkdirSync(dataDir, { recursive: true });
  container = createContainer({
    databaseFile: join(dataDir, 'siquicrafts-booth.sqlite'),
    dataDir,
    isKioskOpen: () => !!kioskWindow,
    connectivity: () => ({ ...connectivity })
  });

  protocol.handle(ASSET_PROTOCOL, async (req) => {
    const id = new URL(req.url).pathname.replace(/^\//, '');
    const found = container.assets.resolvePath(id);
    if (!found) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(found.path).toString());
    return new Response(res.body, { headers: { 'content-type': found.mime, 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
  });

  const handlers = createHandlers(container, {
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
    appInfo: () => ({
      appVersion: app.getVersion(),
      dataDirectory: dataDir,
      platform: `${process.platform} ${process.arch}`,
      electron: process.versions.electron
    })
  });

  ipcMain.handle('sqc:invoke', (event, channel: unknown, input: unknown) =>
    dispatch(String(channel), input, roleOf(event.sender), container.auth, handlers)
  );

  await checkConnectivity();
  setInterval(() => void checkConnectivity(), 30_000).unref();
  createAdminWindow();
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => container?.db.close());
