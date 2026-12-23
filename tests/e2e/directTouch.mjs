// End-to-end test for touches that don't use the mouse pointer. The touchscreen reader only runs on a Mac, so a stand-in
// prints touches here. It shows that touches reach the booth while staff use the admin, not that a real touchscreen works.
import { _electron as electron } from 'playwright-core';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'sqc-e2e-touch-'));
const feed = join(dir, 'feed');
const reader = join(dir, 'reader');
writeFileSync(feed, '');
writeFileSync(`${reader}.off`, `#!/bin/sh\necho ready\nexec tail -n 0 -f '${feed}'\n`);
chmodSync(`${reader}.off`, 0o755);
const env = { ...process.env, SQC_USER_DATA: mkdtempSync(join(tmpdir(), 'sqc-e2e-touch-data-')), SQC_E2E_DIALOG_DIR: dir, SQC_E2E_FAKE_CAMERA: '1', SQC_E2E_TOUCH_READER: reader };
delete env.NODE_OPTIONS;
delete env.SQC_DEV;
const step = (s) => console.log(`✓ ${s}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const print = (...lines) => appendFileSync(feed, lines.map((l) => `${l}\n`).join(''));

const app = await electron.launch({ args: ['--no-sandbox', '.'], env });
try {
  const admin = await app.firstWindow();
  admin.setDefaultTimeout(15_000);
  await admin.setViewportSize({ width: 1440, height: 1000 });
  await admin.getByLabel('Your name').fill('Demo Owner');
  await admin.getByLabel('Username').fill('owner');
  await admin.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await admin.getByLabel('Confirm password').fill('demo-password-123');
  await admin.getByLabel('Kiosk exit PIN').fill('2468');
  await admin.getByRole('button', { name: 'Create owner account' }).click();
  await admin.getByRole('heading', { name: 'Overview' }).waitFor();

  await admin.getByRole('navigation').getByRole('link', { name: 'Devices' }).click();
  await admin.getByLabel('Guests tap while you use the mouse (trial)').click({ force: true });
  await admin.getByText('It starts when the booth screen opens.').waitFor();

  const opened = app.waitForEvent('window');
  await admin.evaluate(() => window.siquicrafts.invoke('booth:launch'));
  const kiosk = await opened;
  kiosk.setDefaultTimeout(15_000);
  await kiosk.getByRole('button', { name: 'Start', exact: true }).waitFor();
  const status = () => admin.evaluate(async () => (await window.siquicrafts.invoke('devices:info')).data.directTouch.status);
  const until = async (want) => {
    for (let i = 0; i < 80 && (await status()) !== want; i++) await wait(100);
    assert.equal(await status(), want);
  };
  await until('not-built');
  step('without the reader the booth still opens, and Devices can say why touch is off');

  renameSync(`${reader}.off`, reader);
  const toggle = async (on) => {
    const r = await admin.evaluate(async (v) => {
      const hw = (await window.siquicrafts.invoke('settings:getAll')).data.hardware;
      return window.siquicrafts.invoke('devices:save', { ...hw, directTouch: v });
    }, on);
    assert.ok(r.ok, JSON.stringify(r));
  };
  await toggle(false);
  await until('off');
  await toggle(true);
  await until('not-found');
  await wait(500);
  print('open');
  await until('working');

  // Staff work in the admin with the mouse while the guest taps Start.
  const kioskFocused = await app.evaluate(async ({ BrowserWindow }) => {
    const all = BrowserWindow.getAllWindows();
    const admin = all.find((w) => !w.webContents.getURL().includes('/kiosk'));
    admin.show();
    admin.focus();
    await new Promise((r) => setTimeout(r, 500));
    return all.find((w) => w !== admin).isFocused();
  });
  assert.equal(kioskFocused, false, 'the admin is the window in front');
  await kiosk.evaluate(() => {
    window.__seen = [];
    for (const t of ['pointerdown', 'click']) window.addEventListener(t, (e) => window.__seen.push(`${t} ${e.pointerType}`), true);
  });
  const at = async (locator, dx = 0, dy = 0) => {
    const b = await locator.boundingBox();
    const v = await kiosk.evaluate(() => [innerWidth, innerHeight]);
    return `${((b.x + b.width / 2 + dx) / v[0]).toFixed(5)} ${((b.y + b.height / 2 + dy) / v[1]).toFixed(5)}`;
  };
  let busy = true;
  const search = (async () => {
    for (let i = 0; busy; i++) await admin.mouse.move(300 + (i % 50) * 10, 300 + (i % 30) * 10);
  })();
  const start = await at(kiosk.getByRole('button', { name: 'Start', exact: true }));
  print(`down ${start}`);
  await wait(60);
  print(`up ${start}`);
  await kiosk.getByRole('heading', { name: 'No designs are ready yet' }).waitFor();
  assert.deepEqual(await kiosk.evaluate(() => window.__seen), ['pointerdown touch', 'click touch']);
  const back = await at(kiosk.getByRole('button', { name: 'Go back' }));
  print(`down ${back}`, `up ${back}`); // a quick tap, both in one go
  await kiosk.getByRole('button', { name: 'Start', exact: true }).waitFor();
  busy = false;
  await search;
  step('the guest taps Start and Go back while the mouse moves in the admin');

  // Swiping a list and dragging
  await kiosk.evaluate(() => {
    const list = document.createElement('div');
    list.id = 'list';
    list.style.cssText = 'position:fixed;inset:10% 30%;overflow-y:auto;background:#fff;z-index:99';
    list.innerHTML = '<div style="height:4000px"></div>';
    document.body.append(list);
    const pad = document.createElement('div');
    pad.id = 'pad';
    pad.style.cssText = 'position:fixed;left:2%;top:40%;width:20%;height:30%;background:#eee;z-index:99;touch-action:none';
    window.__drag = [];
    for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) pad.addEventListener(t, (e) => window.__drag.push([t, Math.round(e.clientX)]));
    document.body.append(pad);
  });
  print('down 0.5 0.7');
  for (let i = 1; i <= 15; i++) {
    print(`move 0.5 ${(0.7 - i * 0.03).toFixed(3)}`);
    await wait(16);
  }
  print('up 0.5 0.25');
  for (let i = 0; i < 30 && (await kiosk.evaluate(() => document.getElementById('list').scrollTop)) < 100; i++) await wait(100);
  assert.ok((await kiosk.evaluate(() => document.getElementById('list').scrollTop)) > 100, 'a swipe scrolls the list');
  print('down 0.05 0.5');
  for (let i = 1; i <= 10; i++) {
    print(`move ${(0.05 + i * 0.01).toFixed(3)} 0.5`);
    await wait(16);
  }
  print('up 0.15 0.5');
  await kiosk.waitForFunction(() => window.__drag.at(-1)?.[0] === 'pointerup');
  const drag = await kiosk.evaluate(() => window.__drag);
  assert.equal(drag[0][0], 'pointerdown');
  assert.ok(drag.at(-1)[1] - drag[0][1] > 80 && drag.length > 4, `the drag follows the finger: ${JSON.stringify(drag)}`);
  step('swiping a list and dragging follow the finger');

  // Unplugged, then held by another app
  await kiosk.evaluate(() => (window.__drag = []));
  print('down 0.05 0.5', 'up 0.05 0.5', 'gone');
  await until('not-found');
  await kiosk.waitForFunction(() => window.__drag.at(-1)?.[0] === 'pointerup');
  print('busy 0xe00002c5');
  await admin.getByText('Another touch app is using the touchscreen. Quit that app.').waitFor();
  await until('not-found'); // it looks again by itself
  print('open');
  await admin.getByText('Touchscreen found. Taps go straight to the booth.').waitFor();
  await admin.getByText('Touchscreen found.').scrollIntoViewIfNeeded();
  await admin.screenshot({ path: join(shots, '95-direct-touch.png') });
  const closed = kiosk.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/kiosk')).destroy());
  await closed;
  await until('off');
  assert.ok(existsSync(reader));
  step('unplugged, held by another app, found again, and given back when the booth screen closes');
  console.log('E2E direct touch test passed.');
} finally {
  await app.close().catch(() => {});
}
