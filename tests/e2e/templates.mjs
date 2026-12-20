// End-to-end test for Phase 2: template library, editor, rendering, versions, import/export, event assignment.
// Native file dialogs are replaced by SQC_E2E_* environment variables (see src/main/main.ts).
import { _electron as electron } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const userData = mkdtempSync(join(tmpdir(), 'sqc-e2e-tpl-'));
const dialogDir = mkdtempSync(join(tmpdir(), 'sqc-e2e-dialog-'));
const exportedTemplate = join(dialogDir, 'DEMO-Paliton-Sunset-Strip.sqctemplate.json');
const env = {
  ...process.env,
  SQC_USER_DATA: userData,
  SQC_E2E_DIALOG_DIR: dialogDir,
  SQC_E2E_PICK_FILE: join(process.cwd(), 'tests/e2e/fixtures/demo-frame.png'),
  SQC_E2E_PICK_TEMPLATE: exportedTemplate,
  // Chromium's built-in fake webcam (moving test pattern). Test-only; never used by the real booth.
  SQC_E2E_FAKE_CAMERA: '1'
};
delete env.NODE_OPTIONS;
delete env.SQC_DEV;

const app = await electron.launch({ args: ['--no-sandbox', '.'], env });
const step = (s) => console.log(`✓ ${s}`);
const pngSize = (file) => {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 1000 });
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const toast = (t) => page.locator('.toast', { hasText: t }).first().waitFor();
  const navTo = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();

  // Setup
  await page.getByLabel('Your name').fill('Demo Owner');
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await page.getByLabel('Confirm password').fill('demo-password-123');
  await page.getByLabel('Kiosk exit PIN').fill('2468');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();

  // Library: seeded collections and print sizes
  await navTo('Template Library');
  for (const c of ['Paliton Beach', 'Salagdoong Beach', 'Cambugahay Falls', 'Mystic Siquijor']) await page.getByRole('button', { name: c }).waitFor();
  await page.getByRole('tab', { name: 'Print sizes' }).click();
  await page.locator('td strong', { hasText: '2×6 in photo strip' }).waitFor();
  await page.locator('td strong', { hasText: '4R photo (4×6 in)' }).waitFor();
  await page.getByRole('button', { name: 'Add print size' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Square 4×4 (test)');
  await page.getByRole('button', { name: 'Save size' }).click();
  await toast('Print size added (not approved yet)');
  await shot('20-print-sizes');
  step('collections and print sizes');

  await page.getByRole('tab', { name: 'Collections' }).click();
  await page.getByRole('heading', { name: 'Mystic Siquijor' }).waitFor();
  await shot('21-collections');

  // New template from a starter layout
  await page.getByRole('tab', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'New template' }).first().click();
  await page.getByLabel('Template name').fill('DEMO Paliton Sunset Strip');
  await page.getByLabel('Collection').selectOption({ label: 'Paliton Beach' });
  await page.getByRole('radio', { name: /3 photos/ }).click();
  await page.waitForTimeout(400);
  await shot('22-new-template');
  await page.getByRole('button', { name: 'Create and open editor' }).click();
  await page.getByRole('heading', { name: 'DEMO Paliton Sunset Strip' }).waitFor();
  await page.waitForTimeout(600);
  step('template created from starter');

  // Undo / redo
  const layerRows = page.locator('.layer-row');
  const before = await layerRows.count();
  await page.locator('.add-btn', { hasText: 'Text' }).first().click();
  assert.equal(await layerRows.count(), before + 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await layerRows.count(), before);
  await page.getByRole('button', { name: 'Redo' }).click();
  assert.equal(await layerRows.count(), before + 1);
  step('undo and redo');

  // Import a frame overlay (demo fixture)
  await page.locator('.add-btn', { hasText: 'Frame overlay' }).click();
  await page.getByText('Overlay: demo-frame.png').waitFor();
  step('artwork import');

  // Drag Photo 1 on the canvas and check its X position changed
  await page.locator('.layer-row', { hasText: 'Photo 1' }).locator('.layer-row__name').click();
  const xBefore = Number(await page.getByLabel('X', { exact: true }).inputValue());
  const hit = page.locator('.hit[data-layer="Photo 1"]');
  const box = await hit.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2 + 5, { steps: 6 });
  await page.mouse.up();
  const xAfter = Number(await page.getByLabel('X', { exact: true }).inputValue());
  assert.ok(xAfter > xBefore, `expected X to grow after drag (${xBefore} -> ${xAfter})`);
  // Nudge with the keyboard
  await page.locator('.stage-wrap').click({ position: { x: 5, y: 5 } });
  await page.locator('.layer-row', { hasText: 'Photo 1' }).locator('.layer-row__name').click();
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((want) => document.querySelector('input[aria-label="X"], #f-x')?.value === String(want) || [...document.querySelectorAll('label')].some((l) => l.textContent.trim() === 'X' && l.control?.value === String(want)), xAfter - 1, { timeout: 5000 }).catch(() => {});
  assert.equal(Number(await page.getByLabel('X', { exact: true }).inputValue()), xAfter - 1);
  step('drag, select and nudge');

  // Customer permissions: add a personal message field
  await page.locator('.add-btn', { hasText: 'Message' }).click();
  await page.getByRole('tab', { name: 'Customer' }).click();
  await page.getByLabel('Personal message', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Personal message', { exact: true }).inputValue(), 'editable');
  await page.getByLabel('Colors').selectOption('presets');
  await shot('23-editor-customer-permissions');

  // Save a new version
  await page.getByRole('tab', { name: 'Template' }).click();
  await page.getByLabel('Version note (optional)').fill('Added demo frame and message');
  await page.getByRole('button', { name: 'Save version' }).click();
  await toast('Saved as version 2');
  await page.locator('.layer-row', { hasText: 'Photo 2' }).locator('.layer-row__name').click();
  await page.waitForTimeout(300);
  await shot('24-editor');
  step('saved version 2');

  // Preview and full-resolution test print
  await page.getByRole('button', { name: 'Preview' }).click();
  await page.getByRole('dialog', { name: 'Template preview' }).locator('img').waitFor();
  await page.waitForTimeout(400);
  await shot('25-preview');
  await page.getByRole('button', { name: 'Export full-resolution test print' }).click();
  await toast('Test print saved');
  const printFile = join(dialogDir, 'DEMO-Paliton-Sunset-Strip-print.png');
  assert.ok(existsSync(printFile));
  assert.deepEqual(pngSize(printFile), [600, 1800]);
  await page.getByRole('button', { name: 'Close' }).click();
  step('preview and 600×1800 px test print');

  // Enable for customers
  await page.getByRole('button', { name: 'Enable' }).click();
  await toast('Template enabled for customers');

  // Library card, export, import
  await page.getByRole('link', { name: 'Template Library' }).first().click();
  await page.locator('.tpl-card', { hasText: 'DEMO Paliton Sunset Strip' }).getByText('Enabled').waitFor();
  await page.getByRole('button', { name: 'Export DEMO Paliton Sunset Strip' }).click();
  await toast('Template file saved');
  assert.ok(existsSync(exportedTemplate));
  await page.getByRole('button', { name: 'Import file' }).click();
  await page.getByRole('heading', { name: 'DEMO Paliton Sunset Strip (2)' }).waitFor();
  await page.getByRole('link', { name: 'Template Library' }).first().click();
  await page.waitForTimeout(500);
  await shot('26-library');
  step('export and re-import template file');

  // Versions: restore version 1 on the original
  await page.getByRole('button', { name: 'Open DEMO Paliton Sunset Strip', exact: true }).click();
  await page.getByRole('tab', { name: 'Template' }).click();
  await page.locator('.versions li', { hasText: 'v1' }).getByRole('button', { name: 'Restore' }).click();
  await toast('Version 1 restored as a new version');
  await page.getByText('v3', { exact: false }).first().waitFor();
  // Bring back version 2 (frame, message, color presets) for the booth session below.
  await page.locator('.versions li', { hasText: 'v2' }).getByRole('button', { name: 'Restore' }).click();
  await toast('Version 2 restored as a new version');
  step('version history restore');

  // Assign to an event
  await navTo('Events');
  await page.getByRole('button', { name: 'New event' }).click();
  await page.getByLabel('Event name').fill('DEMO Garcia Birthday');
  await page.getByRole('button', { name: 'Create event' }).click();
  await toast('Event created as a draft');
  await page.locator('.pick', { hasText: 'DEMO Paliton Sunset Strip' }).first().locator('input').check();
  await toast('Template added to event');
  await page.locator('.pick').first().scrollIntoViewIfNeeded();
  await shot('27-event-templates');
  step('template assigned to event');

  // Launch page lists available templates
  await navTo('Launch Photo Booth');
  await page.locator('.mini-tpl', { hasText: 'DEMO Paliton Sunset Strip' }).waitFor();
  await shot('28-launch-templates');
  step('launch page shows customer templates');

  // Devices: webcam test (Chromium fake camera in this test)
  await navTo('Devices');
  await page.getByRole('button', { name: 'Test camera' }).click();
  await page.locator('p', { hasText: 'Live:' }).waitFor();
  await page.getByRole('button', { name: 'Take test photo' }).click();
  await page.getByRole('img', { name: 'Test photo' }).waitFor();
  await page.waitForTimeout(400);
  await shot('29-devices');
  await page.getByRole('button', { name: 'Turn off camera' }).click();
  step('devices: camera test');

  // Booth session in Tourist Mode: the only public enabled design opens straight to the camera
  await navTo('Launch Photo Booth');
  const kp = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk = await kp;
  const kshot = (name) => kiosk.screenshot({ path: join(shots, `${name}.png`) });
  await kiosk.getByRole('button', { name: /Start photo session/i }).click();
  await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
  await kiosk.locator('.cam__count').waitFor();
  await kshot('30-kiosk-countdown');
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 90_000 });
  step('kiosk: 3 photos taken with countdown');

  await kiosk.getByRole('button', { name: 'Black and white' }).click();
  await kiosk.getByRole('button', { name: /^Message/ }).click();
  for (const k of ['S', 'A', 'L', 'A', 'M', 'A', 'T']) await kiosk.locator('.osk__key', { hasText: new RegExp(`^${k}$`, 'i') }).first().dispatchEvent('pointerdown');
  assert.equal(await kiosk.locator('.osk__field input').inputValue(), 'Salamat');
  await kshot('31-kiosk-keyboard');
  await kiosk.getByRole('button', { name: 'Done' }).click();
  await kiosk.getByText('Salamat').waitFor();
  await kiosk.getByRole('button', { name: 'Retake' }).first().click();
  await kiosk.getByText('Retake', { exact: true }).waitFor();
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 60_000 });
  // One retake allowed by default: the buttons are gone now
  assert.equal(await kiosk.getByRole('button', { name: 'Retake' }).count(), 0);
  await kiosk.waitForTimeout(500);
  await kshot('32-kiosk-review');
  step('kiosk: look, message on the touch keyboard, retake');

  await kiosk.getByRole('button', { name: 'Finish' }).click();
  await kiosk.getByRole('heading', { name: 'All done!' }).waitFor({ timeout: 60_000 });
  const code = (await kiosk.locator('.done__code strong').textContent()).trim();
  assert.match(code, /^[A-Z2-9]{6}$/);
  await kshot('33-kiosk-done');
  await kiosk.getByRole('button', { name: 'Finish' }).click();
  await kiosk.getByRole('button', { name: /Start photo session/i }).waitFor();
  for (let i = 0; i < 5; i++) await kiosk.getByRole('button', { name: 'Staff' }).dispatchEvent('pointerdown');
  const kclosed = kiosk.waitForEvent('close');
  for (const d of '2468') await kiosk.getByRole('button', { name: d, exact: true }).click();
  await kiosk.getByRole('button', { name: 'Exit to admin' }).click();
  await kclosed;
  step(`kiosk: print saved, session ${code}`);

  // Admin: Sessions, print file, Gallery, delete photos
  await navTo('Sessions');
  await page.getByRole('button', { name: code }).click();
  const dlg = page.getByRole('dialog', { name: `Session ${code}` });
  await dlg.getByRole('img', { name: `Final print for session ${code}` }).waitFor();
  await dlg.getByText('Salamat').waitFor();
  await dlg.getByText('Black and white').waitFor();
  await page.waitForTimeout(500);
  await shot('34-session-detail');
  await dlg.getByRole('button', { name: 'Save print file' }).click();
  await toast('Print file saved');
  const printPath = join(dialogDir, `SiquiCrafts-${code}.png`);
  assert.deepEqual(pngSize(printPath), [600, 1800]);
  await dlg.getByRole('button', { name: 'Close' }).click();
  await navTo('Photo Gallery');
  await page.getByRole('button', { name: `Open session ${code}` }).waitFor();
  await page.waitForTimeout(500);
  await shot('35-gallery');
  await navTo('Overview');
  await page.getByText(/Webcam working/).first().waitFor();
  step('admin: session detail, 600×1800 print file, gallery, overview camera status');

  await navTo('Sessions');
  await page.getByRole('button', { name: code }).click();
  await dlg.getByRole('button', { name: 'Delete photos' }).click();
  await dlg.getByRole('button', { name: 'Delete photos' }).click();
  await toast('Photos deleted from this booth');
  await dlg.getByText(/Photos deleted/).waitFor();
  step('delete photos');

  await app.close();
  console.log('E2E templates test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  try {
    for (const w of app.windows()) await w.screenshot({ path: join(shots, `failure-tpl-${Date.now()}.png`) });
  } catch {}
  await app.close().catch(() => {});
  process.exit(1);
}
