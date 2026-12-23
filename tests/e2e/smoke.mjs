// End-to-end smoke test: drives the real Electron app through the Phase 1 flows and saves screenshots.
// Run with `npm run test:e2e` (on Linux CI wrap in xvfb-run). Uses a throwaway data folder.
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const userData = mkdtempSync(join(tmpdir(), 'sqc-e2e-'));
const env = { ...process.env, SQC_USER_DATA: userData };
delete env.NODE_OPTIONS;
delete env.SQC_DEV;

const app = await electron.launch({ args: ['--no-sandbox', '.'], env });
const step = (s) => console.log(`✓ ${s}`);
try {
  const admin = await app.firstWindow();
  await admin.setViewportSize({ width: 1440, height: 900 });
  const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });

  // First-run setup
  await admin.getByRole('heading', { name: 'Welcome to SiquiCrafts Photo Booth' }).waitFor();
  await shot(admin, '01-setup');
  await admin.getByLabel('Your name').fill('Rica (demo)');
  await admin.getByLabel('Username').fill('owner');
  await admin.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await admin.getByLabel('Confirm password').fill('demo-password-123');
  await admin.getByLabel('Booth name').fill('Paliton Beach Booth (demo)');
  await admin.getByLabel('Kiosk exit PIN').fill('2468');
  await admin.getByRole('button', { name: 'Create owner account' }).click();
  await admin.getByRole('heading', { name: 'Overview' }).waitFor();
  await admin.waitForTimeout(400);
  await shot(admin, '02-overview');
  step('setup and overview');

  // Customer accounts live in SiquiCrafts Studio, so the booth menu has no Customer Management page.
  assert.equal(await admin.getByRole('navigation').getByRole('link', { name: /Customer Management/ }).count(), 0);
  step('no placeholder pages in the menu');

  // Create an event
  await admin.getByRole('navigation').getByRole('link', { name: 'Events', exact: true }).click();
  await admin.getByText('No events yet').waitFor();
  await admin.getByRole('button', { name: 'New event' }).click();
  await admin.getByLabel('Event name').fill('DEMO Santos–Reyes Wedding');
  await admin.getByLabel('Event date').fill('2027-02-14');
  await admin.getByLabel('Location').fill('Coco Grove Resort, San Juan');
  await admin.getByLabel('Organizer or client').fill('Demo client');
  await admin.getByLabel('Welcome title').fill('Maria & Jose · 14 February 2027');
  await admin.getByLabel('Welcome message').fill('Thank you for celebrating with us. Strike a pose!');
  await admin.locator('input.input[maxlength="7"]').first().fill('#EC3F7C');
  await shot(admin, '04-event-editor');
  await admin.getByRole('button', { name: 'Create event' }).click();
  await admin.getByText('Event created as a draft').waitFor();
  step('event created');

  // Validation: clear name and try save
  await admin.getByLabel('Event name').fill('');
  await admin.getByRole('button', { name: 'Save changes' }).click();
  await admin.getByText('Event name must be at least 2 characters').waitFor();
  await admin.getByLabel('Event name').fill('DEMO Santos–Reyes Wedding');
  await admin.getByRole('button', { name: 'Save changes' }).click();
  await admin.getByText('Event saved').waitFor();
  step('validation');

  // Activate + use on booth
  await admin.getByRole('button', { name: 'Activate' }).click();
  await admin.getByText('Event activated').waitFor();
  await admin.getByRole('button', { name: 'Use on booth' }).click();
  await admin.getByText('This event is now live on the booth').waitFor();
  await admin.getByText(/Event Mode · DEMO Santos/).waitFor();
  step('event activated and live');

  // Duplicate from list
  await admin.getByRole('navigation').getByRole('link', { name: 'Events', exact: true }).click();
  await admin.getByRole('button', { name: /Duplicate DEMO/ }).click();
  await admin.getByText('Event duplicated as a draft').waitFor();
  await admin.getByRole('heading', { name: 'DEMO Santos–Reyes Wedding (copy)' }).waitFor();
  await admin.getByRole('navigation').getByRole('link', { name: 'Events', exact: true }).click();
  await admin.getByRole('link', { name: 'DEMO Santos–Reyes Wedding (copy)', exact: true }).waitFor();
  await shot(admin, '05-events-list');
  step('duplicate');

  // Settings tabs
  await admin.getByRole('navigation').getByRole('link', { name: 'Settings', exact: true }).click();
  await admin.getByRole('tab', { name: 'Tourist Mode' }).click();
  await admin.getByLabel('Welcome title').fill('Your Siquijor memories, ready to keep');
  await admin.getByRole('button', { name: 'Save changes' }).click();
  await admin.getByText('Settings saved').waitFor();
  await shot(admin, '06-settings-tourist');
  await admin.getByRole('tab', { name: 'Administrator access' }).click();
  await admin.getByLabel('Name', { exact: true }).fill('Demo Manager');
  await admin.getByLabel('Username').fill('manager');
  await admin.getByLabel('Temporary password').fill('manager-pass-123');
  await admin.getByRole('button', { name: 'Add account' }).click();
  await admin.getByText('Account created').waitFor();
  await shot(admin, '07-settings-access');
  step('settings and users');

  // Launch page and kiosk
  await admin.getByRole('navigation').getByRole('link', { name: 'Launch Photo Booth', exact: true }).click();
  await admin.getByRole('heading', { name: 'Launch Photo Booth' }).waitFor();
  await shot(admin, '08-launch');
  const kioskPromise = app.waitForEvent('window');
  await admin.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk = await kioskPromise;
  await kiosk.getByText('Maria & Jose · 14 February 2027').waitFor();
  await kiosk.waitForTimeout(500);
  await shot(kiosk, '09-kiosk-event-welcome');

  // Mode change propagates live to the kiosk: back to Tourist Mode via event deactivate is admin-side; here we just verify flows.
  await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
  // No templates exist in this test, so the booth says so honestly.
  await kiosk.getByText('No designs are ready yet').waitFor();
  await shot(kiosk, '10-kiosk-start-preview');
  await kiosk.getByRole('button', { name: 'Go back' }).click();
  step('kiosk welcome and navigation');

  // Staff exit: 5 taps + wrong PIN + right PIN
  // Keyboard shortcut opens the PIN pad; Escape closes it.
  await kiosk.keyboard.press('Control+Shift+KeyE');
  await kiosk.getByRole('dialog', { name: 'Staff exit' }).waitFor();
  await kiosk.keyboard.press('Escape');
  await kiosk.getByRole('dialog', { name: 'Staff exit' }).waitFor({ state: 'detached' });
  for (let i = 0; i < 5; i++) await kiosk.getByRole('button', { name: 'Staff' }).dispatchEvent('pointerdown');
  await kiosk.getByRole('dialog', { name: 'Staff exit' }).waitFor();
  await kiosk.keyboard.type('1111');
  await kiosk.keyboard.press('Enter');
  await kiosk.getByText('Incorrect PIN').waitFor();
  for (const d of '1111') await kiosk.getByRole('button', { name: d, exact: true }).click();
  await kiosk.getByRole('button', { name: 'Exit to admin' }).click();
  await kiosk.getByText('Incorrect PIN').waitFor();
  await shot(kiosk, '11-kiosk-pinpad');
  // Forgot PIN: a manager account is refused (owners only), then back to the PIN.
  await kiosk.getByRole('button', { name: /Forgot PIN/ }).click();
  await kiosk.getByLabel('Username').fill('manager');
  await kiosk.getByLabel('Password').fill('wrong-password');
  await kiosk.getByRole('button', { name: 'Exit to admin' }).click();
  await kiosk.getByText('Username or password is incorrect').waitFor();
  await shot(kiosk, '11b-kiosk-forgot-pin');
  await kiosk.getByRole('button', { name: 'Use the PIN instead' }).click();
  const closed = kiosk.waitForEvent('close');
  for (const d of '2468') await kiosk.getByRole('button', { name: d, exact: true }).click();
  await kiosk.getByRole('button', { name: 'Exit to admin' }).click();
  await closed;
  step('kiosk PIN exit');

  // Back in admin: switch to Tourist Mode and relaunch to confirm tourist branding
  await admin.getByRole('button', { name: 'Tourist Mode' }).click();
  await admin.getByRole('button', { name: 'Switch to Tourist Mode' }).click();
  await admin.getByText('Switched to Tourist Mode').waitFor();
  const k2p = app.waitForEvent('window');
  await admin.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const k2 = await k2p;
  await k2.getByText('Your Siquijor memories, ready to keep').waitFor();
  await k2.waitForTimeout(500);
  await shot(k2, '12-kiosk-tourist-welcome');
  step('tourist mode kiosk');

  // One screen: the admin hides. Two screens (the second one simulated): it stays open on the screen without the booth.
  const adminShown = () =>
    app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/kiosk'));
      return { visible: w.isVisible(), x: w.getBounds().x };
    });
  assert.equal((await adminShown()).visible, false, 'admin hides on a single screen');
  const exitKiosk = async (k) => {
    const gone = k.waitForEvent('close');
    await k.keyboard.press('Control+Shift+KeyE');
    for (const d of '2468') await k.getByRole('button', { name: d, exact: true }).click();
    await k.getByRole('button', { name: 'Exit to admin' }).click();
    await gone;
    await admin.waitForTimeout(500);
  };
  await exitKiosk(k2);
  assert.equal((await adminShown()).visible, true, 'admin comes back');
  await app.evaluate(({ screen }) => {
    const main = screen.getPrimaryDisplay();
    const touch = { ...main, id: 987, label: 'Simulated touchscreen', internal: false, bounds: { ...main.bounds, x: main.bounds.x + main.bounds.width } };
    screen.getAllDisplays = () => [main, touch];
    screen.getPrimaryDisplay = () => main;
    screen.getDisplayMatching = (r) => (r.x >= touch.bounds.x ? touch : main);
  });
  const k3p = app.waitForEvent('window');
  await admin.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const k3 = await k3p;
  await k3.getByText('Your Siquijor memories, ready to keep').waitFor();
  assert.equal((await adminShown()).visible, true, 'admin stays open beside the booth');
  await admin.getByText('The booth screen is open').waitFor();
  await admin.getByRole('navigation').getByRole('link', { name: 'Sessions', exact: true }).click();
  await admin.getByRole('heading', { name: 'Sessions' }).first().waitFor();
  // Its close button does nothing while the booth is open.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('/kiosk')).close());
  assert.equal((await adminShown()).visible, true, 'admin stays open after its close button');
  // The touchscreen is unplugged: guests now see the booth on the only screen, so the admin hides.
  await app.evaluate(({ screen }) => {
    const main = screen.getPrimaryDisplay();
    screen.getAllDisplays = () => [main];
    screen.getDisplayMatching = () => main;
    screen.emit('display-removed', {}, main);
  });
  await admin.waitForTimeout(2500);
  const hidden = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((x) => !x.isVisible()).length);
  assert.equal(hidden, 1, 'admin hides when the touchscreen is unplugged');
  await exitKiosk(k3);
  step('admin stays open on the other screen, and hides when there is only one');

  // Persistence across restart: close and relaunch, sign in.
  await app.close();
  const app2 = await electron.launch({ args: ['--no-sandbox', '.'], env });
  const a2 = await app2.firstWindow();
  await a2.getByRole('heading', { name: 'Admin sign in' }).waitFor();
  await a2.setViewportSize({ width: 1440, height: 900 });
  await shot(a2, '13-login');
  await a2.getByLabel('Username').fill('owner');
  await a2.getByLabel('Password').fill('wrong-password');
  await a2.getByRole('button', { name: 'Sign in' }).click();
  await a2.getByText('Username or password is incorrect').waitFor();
  await a2.getByLabel('Password').fill('demo-password-123');
  await a2.getByRole('button', { name: 'Sign in' }).click();
  await a2.getByRole('heading', { name: 'Overview' }).waitFor();
  await a2.getByText('Upcoming events').first().waitFor();
  assert.ok(await a2.getByText('DEMO Santos–Reyes Wedding').first().isVisible());
  await shot(a2, '14-overview-after-restart');
  step('data persists after restart; sign-in works');
  await app2.close();
  console.log('E2E smoke test passed. Screenshots in tests/e2e/screenshots/');
} catch (e) {
  console.error('E2E FAILED:', e);
  try {
    for (const w of app.windows()) await w.screenshot({ path: join(shots, `failure-${Date.now()}.png`) });
  } catch {}
  await app.close().catch(() => {});
  process.exit(1);
}
