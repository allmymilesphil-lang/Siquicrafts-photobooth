// End-to-end test for Phase 2: template library, editor, rendering, versions, import/export, event assignment.
// Native file dialogs are replaced by SQC_E2E_* environment variables (see src/main/main.ts).
import { _electron as electron, chromium } from 'playwright-core';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { startFakeCloud } from './fakeCloud.mjs';

const cloud = await startFakeCloud();
// The customer app (cloud/website, built by `npm run build:web`) served locally, talking to the fake cloud.
// Shared website files (shop.css, images) come from a checkout of the website repo when SQC_E2E_WEBSITE_DIR is set.
const web = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'booth.html';
  if (path.includes('..')) return res.writeHead(400).end();
  if (path === 'assets/config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end(`window.SHOP = { supabaseUrl: ${JSON.stringify(cloud.url)}, supabaseKey: 'test-publishable-key' };`);
  }
  if (path === 'assets/vendor/supabase.js') {
    // Stand-in for the website's Supabase script: a signed-in customer (the app is for signed-in customers only).
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end(`window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'customer-jwt' } } }) } }) };`);
  }
  if (path === 'account.html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Sign in</h1>');
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2', woff: 'font/woff' };
  for (const dir of [join(process.cwd(), 'cloud/website'), process.env.SQC_E2E_WEBSITE_DIR].filter(Boolean)) {
    const f = join(dir, path);
    if (existsSync(f)) {
      res.writeHead(200, { 'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream' });
      return res.end(readFileSync(f));
    }
  }
  res.writeHead(404).end();
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const webUrl = `http://127.0.0.1:${web.address().port}`;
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
  SQC_E2E_PICK_STICKERS: join(process.cwd(), 'tests/e2e/fixtures/demo-sticker.png'),
  // Chromium's built-in fake webcam (moving test pattern). Test-only; never used by the real booth.
  SQC_E2E_FAKE_CAMERA: '1',
  // A stand-in printer whose jobs are written to dialogDir as JSON. Test-only.
  SQC_E2E_PRINT_LOG: '1',
  // Lets the booth key be stored without a keychain (Linux test machines only). The cloud is a local fake.
  SQC_E2E_CLOUD: '1'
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

  // Staff take the money at the booth: Cash or GCash, then the PIN
  const typePin = async (kiosk, pin) => {
    for (const d of pin) await kiosk.locator('.pinpad').getByRole('button', { name: d, exact: true }).click();
  };
  const staffPays = async (kiosk, method = 'Cash') => {
    await kiosk.getByRole('heading', { name: 'Pay first' }).waitFor();
    await kiosk.getByRole('button', { name: 'Pay our staff' }).click();
    await kiosk.getByRole('button', { name: method, exact: true }).click();
    await typePin(kiosk, '2468');
    await kiosk.getByRole('button', { name: 'Paid, open the camera' }).click();
  };
  const setPayFirst = (on) =>
    page.evaluate(async (payFirst) => {
      const all = await window.siquicrafts.invoke('settings:getAll');
      const r = await window.siquicrafts.invoke('settings:update', { section: 'kiosk', value: { ...all.data.kiosk, payFirst } });
      if (!r.ok) throw new Error(JSON.stringify(r));
    }, on);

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
  for (const c of ['Paliton Beach', 'Salagdoong Beach', 'Cambugahay Falls', 'Mystic Siquijor']) await page.locator('.coll-item', { hasText: c }).waitFor();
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

  // Rename and delete a template, then rename and delete a collection
  await page.getByRole('button', { name: 'Rename DEMO Paliton Sunset Strip (2)' }).click();
  await page.getByLabel('Template name').fill('DEMO Imported Copy');
  await page.getByRole('button', { name: 'Save name' }).click();
  await toast('Template renamed');
  await page.locator('.tpl-card__name', { hasText: 'DEMO Imported Copy' }).waitFor();
  await page.getByRole('button', { name: 'Delete DEMO Imported Copy' }).click();
  await page.getByRole('dialog').getByText('Photos and reprints from past sessions').waitFor();
  await shot('26b-delete-template');
  await page.getByRole('button', { name: 'Delete template' }).click();
  await toast('Template deleted');
  await page.locator('.tpl-card__name', { hasText: 'DEMO Imported Copy' }).waitFor({ state: 'detached' });
  await page.locator('.coll-row', { hasText: 'Salagdoong Beach' }).hover();
  await page.waitForTimeout(200);
  await shot('26c-collection-tools');
  await page.getByRole('button', { name: 'Rename Salagdoong Beach' }).click();
  await page.getByLabel('Collection name').fill('Salagdoong Beach Maria');
  await page.getByRole('button', { name: 'Save collection' }).click();
  await toast('Collection saved');
  await page.locator('.coll-item', { hasText: 'Salagdoong Beach Maria' }).waitFor();
  await page.locator('.coll-row', { hasText: 'Salagdoong Beach Maria' }).hover();
  await page.getByRole('button', { name: 'Delete Salagdoong Beach Maria' }).click();
  await page.getByRole('button', { name: 'Delete collection' }).click();
  await toast('Collection deleted');
  await page.locator('.coll-item', { hasText: 'Salagdoong Beach' }).waitFor({ state: 'detached' });
  step('rename and delete templates and collections');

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

  // Stickers: make an uploaded pack (demonstration sticker) next to the built-in island stickers
  await navTo('Stickers');
  await page.getByText('No sticker packs yet').waitFor();
  await page.getByRole('button', { name: 'New sticker pack' }).first().click();
  await page.getByLabel('Pack name').fill('DEMO Party');
  await page.getByRole('button', { name: 'Create pack' }).click();
  await toast('Sticker pack created');
  await page.getByRole('button', { name: 'Add stickers to DEMO Party' }).click();
  await toast('1 sticker added to DEMO Party');
  await page.getByRole('img', { name: 'demo sticker' }).waitFor();
  await page.waitForTimeout(300);
  await shot('29b-sticker-packs');
  step('stickers: uploaded pack with a PNG sticker');

  // Booth session in Tourist Mode: the only public enabled design opens straight to the camera
  await navTo('Launch Photo Booth');
  const kp = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk = await kp;
  const kshot = (name) => kiosk.screenshot({ path: join(shots, `${name}.png`) });
  await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
  await kiosk.getByRole('heading', { name: 'Who is in the photo?' }).waitFor();
  await kshot('29c-kiosk-party');
  await kiosk.getByRole('button', { name: /^Barkada/ }).click();
  await kiosk.getByRole('button', { name: 'I am ready' }).click();
  await kiosk.locator('.cam__count').waitFor();
  await kshot('30-kiosk-countdown');
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 90_000 });
  step('kiosk: 6 photos taken with countdown for a 3-photo strip');

  await kshot('30a-kiosk-photos');
  // All booth filters are offered for every design (Settings → Kiosk → Photo filters).
  await kiosk.getByRole('tab', { name: 'Look' }).click();
  for (const f of ['Original', 'Black and white', 'Warm vintage', 'Tropical warm', 'Soft film']) await kiosk.getByRole('group', { name: 'Look' }).getByRole('button', { name: f }).waitFor();
  await kiosk.getByRole('button', { name: 'Tropical warm' }).click();
  await kshot('30b-kiosk-filters');
  await kiosk.getByRole('button', { name: 'Black and white' }).click();
  await kiosk.getByRole('tab', { name: 'Words' }).click();
  await kiosk.getByRole('button', { name: /^Message/ }).click();
  for (const k of ['S', 'A', 'L', 'A', 'M', 'A', 'T']) await kiosk.locator('.osk__key', { hasText: new RegExp(`^${k}$`, 'i') }).first().dispatchEvent('pointerdown');
  assert.equal(await kiosk.locator('.osk__field input').inputValue(), 'Salamat');
  await kshot('31-kiosk-keyboard');
  await kiosk.getByRole('button', { name: 'Done' }).click();
  await kiosk.getByText('Salamat').waitFor();
  await kiosk.getByRole('tab', { name: 'Photos' }).click();
  await kiosk.getByRole('button', { name: 'Photo 1, in spot 1' }).click();
  await kiosk.getByRole('button', { name: /^Retake this photo/ }).click();
  await kiosk.getByRole('button', { name: 'Take it again' }).click();
  await kiosk.getByText('Retake photo 1').waitFor();
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 60_000 });
  // One retake allowed by default: the button is gone now
  await kiosk.getByRole('button', { name: 'Photo 1, in spot 1' }).click();
  assert.equal(await kiosk.getByRole('button', { name: /Retake/ }).count(), 0);
  await kiosk.getByRole('button', { name: 'Done', exact: true }).click();
  await kiosk.waitForTimeout(500);
  await kshot('32-kiosk-review');
  step('kiosk: look, message on the touch keyboard, retake');

  // Extra photos: the guest drags photos on the strip to swap them, and picks an unused photo for a spot.
  const arrPv = kiosk.getByLabel('Preview of your print');
  assert.equal(await kiosk.getByRole('group', { name: 'Your photos' }).getByRole('button', { name: /^Photo \d/ }).count(), 6);
  assert.equal(await arrPv.getAttribute('data-arrangement'), '1,2,3');
  const arrSpots = JSON.parse(await arrPv.getAttribute('data-spots'));
  const arrBox = await arrPv.boundingBox();
  const spotPt = (s) => ({ x: arrBox.x + arrBox.width * s.cx, y: arrBox.y + arrBox.height * s.cy });
  await kiosk.mouse.move(spotPt(arrSpots[0]).x, spotPt(arrSpots[0]).y);
  await kiosk.mouse.down();
  await kiosk.mouse.move(spotPt(arrSpots[1]).x, spotPt(arrSpots[1]).y, { steps: 8 });
  await kiosk.mouse.up();
  assert.equal(await arrPv.getAttribute('data-arrangement'), '2,1,3');
  await kiosk.getByRole('button', { name: 'Photo 5, not used' }).click();
  await kiosk.getByText('Tap a spot on your print').waitFor();
  await kiosk.mouse.click(spotPt(arrSpots[2]).x, spotPt(arrSpots[2]).y);
  assert.equal(await arrPv.getAttribute('data-arrangement'), '2,1,5');
  await kiosk.mouse.click(spotPt(arrSpots[0]).x, spotPt(arrSpots[0]).y);
  await kiosk.getByText('Tap another photo to swap.').waitFor();
  await kiosk.waitForTimeout(300);
  await kshot('32b-kiosk-arrange');
  await kiosk.getByRole('button', { name: 'Photo 6, not used' }).click();
  assert.equal(await arrPv.getAttribute('data-arrangement'), '6,1,5');
  // The picked photo zooms with the slider and moves with one finger; undo takes both back.
  const crops = async () => JSON.parse(await arrPv.getAttribute('data-crops'));
  await kiosk.getByLabel('Zoom').fill('2');
  assert.deepEqual(await crops(), [{ photo: 6, zoom: 2, x: 0, y: 0 }]);
  await kiosk.mouse.move(spotPt(arrSpots[0]).x, spotPt(arrSpots[0]).y);
  await kiosk.mouse.down();
  await kiosk.mouse.move(spotPt(arrSpots[0]).x + 30, spotPt(arrSpots[0]).y + 14, { steps: 4 });
  await kiosk.mouse.up();
  const moved = (await crops())[0];
  assert.ok(moved.x > 0.05 && moved.y > 0.05, `photo moved inside its spot (${JSON.stringify(moved)})`);
  assert.equal(await arrPv.getAttribute('data-arrangement'), '6,1,5', 'moving a picked photo does not swap it');
  await kiosk.waitForTimeout(200);
  await kshot('32a-kiosk-zoom');
  await kiosk.waitForTimeout(900);
  await kiosk.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await crops(), []);
  await kiosk.getByRole('button', { name: 'Redo' }).click();
  assert.deepEqual(await crops(), [moved]);
  step('kiosk: photo zoomed and moved, undo and redo');
  step('kiosk: photos swapped by dragging, unused photos 5 and 6 put on the strip');

  // Island stickers: the passport stamp is already on; add a sticker, resize, turn and drag it.
  await kiosk.getByRole('tab', { name: 'Stickers' }).click();
  await kiosk.getByRole('group', { name: 'Stickers' }).waitFor();
  assert.equal(await kiosk.getByRole('button', { name: 'Add passport stamp' }).count(), 0);
  await kiosk.getByRole('button', { name: 'Add Hibiscus sticker' }).click();
  await kiosk.getByRole('button', { name: 'Bigger' }).click();
  await kiosk.getByRole('button', { name: 'Turn' }).click();
  await kiosk.getByRole('button', { name: 'Add Sea turtle sticker' }).click();
  const prev = await kiosk.getByLabel('Preview of your print').boundingBox();
  await kiosk.mouse.move(prev.x + prev.width / 2, prev.y + prev.height * 0.32);
  await kiosk.mouse.down();
  await kiosk.mouse.move(prev.x + prev.width * 0.3, prev.y + prev.height * 0.5, { steps: 6 });
  await kiosk.mouse.up();
  await kiosk.getByRole('button', { name: 'Add Fireflies sticker' }).click();
  await kiosk.getByRole('button', { name: 'Remove' }).click();
  await kiosk.getByRole('button', { name: 'Add Palm tree sticker' }).click();
  // Uploaded pack shows as its own tab
  await kiosk.getByRole('group', { name: 'Sticker packs' }).getByRole('button', { name: 'DEMO Party' }).click();
  await kiosk.getByRole('button', { name: 'Add demo sticker sticker' }).click();
  // Swiping the sticker list with a touchscreen that acts as a mouse: the list moves and no sticker is added by the swipe
  await kiosk.getByRole('group', { name: 'Sticker packs' }).getByRole('button', { name: 'Island' }).click();
  await kiosk.addStyleTag({ content: '.review__pane { max-height: 260px !important; }' }).then((tag) => tag.evaluate((el) => (el.id = 'short-pane')));
  const pane = kiosk.locator('.review__pane');
  const paneBox = await pane.boundingBox();
  const stickersBefore = await kiosk.getByLabel('Preview of your print').getAttribute('data-sticker-count');
  await kiosk.mouse.move(paneBox.x + 60, paneBox.y + 220);
  await kiosk.mouse.down();
  await kiosk.mouse.move(paneBox.x + 60, paneBox.y + 120, { steps: 5 });
  await kiosk.mouse.up();
  assert.ok((await pane.evaluate((el) => el.scrollTop)) > 40, 'the sticker list should move with the finger');
  assert.equal(await kiosk.getByLabel('Preview of your print').getAttribute('data-sticker-count'), stickersBefore, 'a swipe is not a tap');
  await kiosk.evaluate(() => {
    document.getElementById('short-pane').remove();
    document.querySelector('.review__pane').scrollTop = 0;
  });
  await kiosk.getByRole('group', { name: 'Sticker packs' }).getByRole('button', { name: 'DEMO Party' }).click();
  // Free resize: drag the corner handle, mouse wheel, and a two-finger pinch on the touchscreen
  const canvasEl = kiosk.getByLabel('Preview of your print');
  const selInfo = async () => JSON.parse(await canvasEl.getAttribute('data-selected-sticker'));
  const toScreen = async (tx, ty) => {
    const b = await canvasEl.boundingBox();
    const s0 = await selInfo();
    return { x: b.x + tx * s0.fit, y: b.y + ty * s0.fit };
  };
  let st = await selInfo();
  const h = st.size / 2 + 6 / st.fit;
  const hp = await toScreen(st.x + h, st.y + h);
  await kiosk.mouse.move(hp.x, hp.y);
  await kiosk.mouse.down();
  await kiosk.mouse.move(hp.x + 40, hp.y + 40, { steps: 5 });
  await kiosk.mouse.up();
  const afterHandle = await selInfo();
  assert.ok(afterHandle.size > st.size + 20, `handle should enlarge (${st.size} -> ${afterHandle.size})`);
  const c = await toScreen(afterHandle.x, afterHandle.y);
  await kiosk.mouse.move(c.x, c.y);
  await kiosk.mouse.wheel(0, 200);
  await kiosk.waitForTimeout(100);
  const afterWheel = await selInfo();
  assert.ok(afterWheel.size < afterHandle.size, 'wheel down should shrink');
  const pv = kiosk.locator('.livepreview');
  const touch = (type, id, x, y) => pv.dispatchEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: x, clientY: y, bubbles: true });
  await touch('pointerdown', 11, c.x - 30, c.y);
  await touch('pointerdown', 12, c.x + 30, c.y);
  for (let k = 1; k <= 5; k++) {
    await touch('pointermove', 11, c.x - 30 - k * 8, c.y - k * 4);
    await touch('pointermove', 12, c.x + 30 + k * 8, c.y + k * 4);
  }
  await touch('pointerup', 11, c.x - 70, c.y - 20);
  await touch('pointerup', 12, c.x + 70, c.y + 20);
  const afterPinch = await selInfo();
  assert.ok(afterPinch.size > afterWheel.size * 1.5, `pinch should enlarge (${afterWheel.size} -> ${afterPinch.size})`);
  assert.ok(Math.abs(afterPinch.rotation - afterWheel.rotation) > 5, 'pinch twist should turn');
  await kiosk.waitForTimeout(150);
  await kshot('32c-kiosk-sticker-resize');
  await kiosk.getByRole('button', { name: 'Looks good' }).click();
  await kiosk.waitForTimeout(300);
  await kshot('32b-kiosk-stickers');
  step('kiosk: island stickers and passport stamp');

  await kiosk.getByRole('button', { name: 'See my print' }).click();
  await kiosk.getByRole('heading', { name: 'Happy with it?' }).waitFor();
  await kiosk.getByRole('button', { name: /^(Print|Finish)$/ }).click();
  await kiosk.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
  const code = (await kiosk.locator('.done__code strong').textContent()).trim();
  assert.match(code, /^[A-Z2-9]{6}$/);
  await kshot('33-kiosk-done');
  await kiosk.getByRole('button', { name: 'Finish' }).click();
  await kiosk.getByRole('button', { name: 'Start', exact: true }).waitFor();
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
  await dlg.getByRole('button', { name: 'Close' }).click();

  // Phase 4a: products (DEMO prices for the test only), printer setup, product choice in the kiosk, printing a session
  const printLogs = () => readdirSync(dialogDir).filter((f) => f.startsWith('print-')).map((f) => JSON.parse(readFileSync(join(dialogDir, f), 'utf8')));
  await navTo('Products and Packages');
  await page.getByText('No products yet').waitFor();
  for (const [name, size, price] of [
    ['DEMO 2×6 strip', '2×6 in photo strip', '200'],
    ['DEMO 4R photo', '4R photo (4×6 in)', '250']
  ]) {
    await page.getByRole('button', { name: 'Add product' }).first().click();
    await page.getByLabel('Product name').fill(name);
    await page.getByLabel('Print size').selectOption({ label: size });
    await page.getByLabel('Price (₱)').fill(price);
    await page.getByRole('dialog').getByRole('button', { name: /^(Add|Save) product$/ }).click();
    await toast('Product added (off sale until you put it on sale)');
    await page.getByRole('button', { name: `Put ${name} on sale` }).click();
    await toast('Product is on sale');
  }
  await page.locator('td', { hasText: '₱200.00' }).waitFor();
  await page.waitForTimeout(300);
  await shot('40-products');
  step('products added and put on sale');

  await navTo('Print Manager');
  await page.getByRole('button', { name: 'Add Test printer (automated tests)' }).click();
  await toast('Printer added');
  await page.locator('.printer td strong', { hasText: '2×6 in photo strip' }).waitFor();
  await page.locator('.printer td strong', { hasText: '4R photo (4×6 in)' }).waitFor();
  const stripRow = page.locator('.printer tr', { hasText: '2×6 in photo strip' });
  await stripRow.getByRole('button', { name: 'Test print' }).click();
  await toast('Test print sent');
  await page.locator('td', { hasText: 'Sent to printer' }).first().waitFor({ timeout: 20_000 });
  assert.ok(printLogs().some((j) => j.test), 'test print recorded');
  await stripRow.getByRole('button', { name: 'It printed right' }).click();
  await toast('Test print confirmed');
  await page.getByLabel('Printer for 2×6 in photo strip').selectOption({ index: 1 });
  await toast('Printer choice saved');
  await page.waitForTimeout(300);
  await shot('41-print-manager');
  step('printer added with suggested L8050 paper setups, test print, confirmed, Tourist route');

  // QR delivery: point the booth at the fake cloud, connect with an owner sign-in
  await navTo('QR and Photo Delivery');
  await page.getByText('QR codes appear on the thank-you screen once the booth is connected').waitFor();
  await page.getByLabel('Download page address').fill('https://siquicraft.example/photos.html');
  await page.locator('summary', { hasText: 'Cloud project (advanced)' }).click();
  await page.getByLabel('Project address').fill(cloud.url);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast('Download page saved');
  await page.getByLabel('Owner email').fill(cloud.owner.email);
  await page.getByLabel('Owner password').fill('wrong-password');
  await page.getByRole('button', { name: 'Connect booth' }).click();
  await toast('Email or password is not correct');
  await page.getByLabel('Owner password').fill(cloud.owner.password);
  await page.getByRole('button', { name: 'Connect booth' }).click();
  await toast('Booth connected');
  await page.getByText('QR codes are on. Guests see one after each session.').waitFor();
  assert.equal(cloud.state.booths.length, 1);
  step('QR delivery: download page set, booth connected (wrong password refused)');

  await navTo('Launch Photo Booth');
  const kp2 = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk2 = await kp2;
  await kiosk2.getByRole('button', { name: 'Start', exact: true }).click();
  await kiosk2.getByRole('heading', { name: 'Who is in the photo?' }).waitFor();
  // The 4R photo has no design on offer in Tourist Mode, so guests only see the strip and its price.
  await kiosk2.getByText('₱200.00').first().waitFor();
  assert.equal(await kiosk2.getByText('₱250.00').count(), 0, 'a product without a design is not offered');
  await kiosk2.screenshot({ path: join(shots, '42-kiosk-products.png') });
  await kiosk2.getByRole('button', { name: /^Classic/ }).click();
  // Pay first: two sets cost twice as much; back to one. The camera opens only after staff enter the PIN.
  await kiosk2.getByRole('heading', { name: 'Pay first' }).waitFor();
  await kiosk2.getByText('₱200.00').waitFor();
  await kiosk2.getByRole('button', { name: 'More' }).click();
  await kiosk2.getByText('₱400.00').waitFor();
  await kiosk2.getByRole('button', { name: 'Fewer' }).click();
  await kiosk2.waitForTimeout(300);
  await kiosk2.screenshot({ path: join(shots, '42b-kiosk-pay.png') });
  await kiosk2.getByRole('button', { name: 'Pay our staff' }).click();
  await typePin(kiosk2, '1111');
  await kiosk2.getByRole('button', { name: 'Paid, open the camera' }).click();
  await kiosk2.getByText('Incorrect PIN').waitFor();
  assert.equal(await kiosk2.getByRole('button', { name: 'I am ready' }).count(), 0, 'no camera without payment');
  await kiosk2.screenshot({ path: join(shots, '42c-kiosk-pay-staff.png') });
  await kiosk2.getByRole('button', { name: 'Cancel' }).click();
  await staffPays(kiosk2);
  await kiosk2.getByRole('button', { name: 'I am ready' }).click();
  await kiosk2.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 90_000 });
  await kiosk2.getByRole('button', { name: 'See my print' }).click();
  await kiosk2.getByRole('heading', { name: 'Happy with it?' }).waitFor();
  // The product says 1 copy, but a sheet always holds two strips: show both
  await kiosk2.getByText('We cut along the dotted line').waitFor();
  assert.equal(await kiosk2.locator('.check__paper img').count(), 2, 'both strips are shown');
  await kiosk2.getByText('Paid', { exact: true }).waitFor();
  assert.equal(await kiosk2.getByRole('button', { name: 'More' }).count(), 0, 'paid sets are fixed');
  await kiosk2.waitForTimeout(300);
  await kiosk2.screenshot({ path: join(shots, '43-kiosk-check.png') });
  await kiosk2.getByRole('button', { name: /^(Print|Finish)$/ }).click();
  await kiosk2.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
  const code2 = (await kiosk2.locator('.done__code strong').textContent()).trim();
  await kiosk2.getByRole('img', { name: 'QR code to download your photo' }).waitFor();
  // Delivery is connected, so the booth also recorded the moving clip after the photos.
  await kiosk2.getByText('Scan for your photo and clip').waitFor();
  await kiosk2.waitForTimeout(400);
  await kiosk2.screenshot({ path: join(shots, '44-kiosk-qr.png') });
  await kiosk2.getByRole('button', { name: 'Finish' }).click();
  await kiosk2.getByRole('button', { name: 'Start', exact: true }).waitFor();
  for (let i = 0; i < 5; i++) await kiosk2.getByRole('button', { name: 'Staff' }).dispatchEvent('pointerdown');
  // Forgot PIN: the owner leaves with their admin account instead.
  await kiosk2.getByRole('button', { name: /Forgot PIN/ }).click();
  const kclosed2 = kiosk2.waitForEvent('close');
  await kiosk2.getByLabel('Username').fill('owner');
  await kiosk2.getByLabel('Password').fill('demo-password-123');
  await kiosk2.getByRole('button', { name: 'Exit to admin' }).click();
  await kclosed2;
  step(`kiosk: product choice, session ${code2}`);

  await navTo('Sessions');
  await page.getByRole('button', { name: code2 }).click();
  const dlg2 = page.getByRole('dialog', { name: `Session ${code2}` });
  await dlg2.getByText('DEMO 2×6 strip · ₱200.00').waitFor();
  await dlg2.locator('.badge', { hasText: 'Paid · Cash' }).waitFor();
  await dlg2.getByText('Not printed yet.').waitFor();
  await dlg2.getByRole('button', { name: 'Print', exact: true }).click();
  await toast('Sent to the print queue');
  await dlg2.locator('td', { hasText: 'Sent to printer' }).waitFor({ timeout: 20_000 });
  const sessionJob = printLogs().find((j) => !j.test && j.imagePath);
  assert.ok(sessionJob, 'session print recorded');
  await dlg2.getByRole('button', { name: 'Reprint' }).waitFor();
  await page.waitForTimeout(300);
  await shot('43-session-printed');
  await dlg2.getByRole('button', { name: 'Close' }).click();
  await navTo('Overview');
  await page.getByText(/found by macOS/).first().waitFor();
  step('session printed from admin, reprint offered, overview printer status');

  // The photo reached the (fake) cloud with only a token hash; the delivery page lists it
  for (let i = 0; i < 50 && cloud.state.deliveries.size === 0; i++) await page.waitForTimeout(200);
  assert.equal(cloud.state.deliveries.size, 1);
  const up = [...cloud.state.deliveries.values()][0];
  assert.equal(up.shortCode, code2);
  assert.match(up.tokenHash, /^[0-9a-f]{64}$/);
  const clipB64 = cloud.state.objects.get(`${up.id}.gif`);
  assert.ok(clipB64, 'moving clip uploaded with the photo');
  const clip = Buffer.from(clipB64, 'base64');
  assert.equal(clip.subarray(0, 6).toString('latin1'), 'GIF89a');
  writeFileSync(join(shots, '44b-moving-clip.gif'), clip);
  step(`moving clip uploaded: ${Math.round(clip.length / 1024)} KB`);
  await navTo('QR and Photo Delivery');
  await page.locator('tr', { hasText: code2 }).getByText('Ready to download').waitFor();
  await page.getByRole('button', { name: `Show QR for ${code2}` }).click();
  await page.getByRole('img', { name: `QR code for session ${code2}` }).waitFor();
  await page.waitForTimeout(300);
  await shot('45-delivery');
  await page.getByRole('button', { name: 'Done' }).click();
  // Deleting the photos on the booth removes the online copy too
  await navTo('Sessions');
  await page.getByRole('button', { name: code2 }).click();
  const dlg3 = page.getByRole('dialog', { name: `Session ${code2}` });
  await dlg3.getByText('Ready to download').waitFor();
  await dlg3.getByRole('button', { name: 'Delete photos' }).click();
  await dlg3.getByRole('button', { name: 'Delete photos' }).click();
  await toast('Photos deleted from this booth');
  for (let i = 0; i < 50 && !up.deletedAt; i++) await page.waitForTimeout(200);
  assert.ok(up.deletedAt, 'online copy removed');
  assert.equal(cloud.state.objects.size, 0);
  await dlg3.getByRole('button', { name: 'Close' }).click();
  step('QR delivery: uploaded with token hash only, QR in admin, online copy removed with the photos');

  // App print orders: an own-photo strip order from the customer app shows on the booth and can be marked ready
  cloud.state.printOrders.push({
    id: '0b8f3a52-6f0e-4c37-9d1b-2f0d7c9e1a11', orderNo: 2, productName: 'Own photo strips', qty: 1, status: 'received', customerName: 'DEMO Guest',
    total: 200, paid: 200, createdAt: new Date().toISOString(), strip: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')
  });
  await navTo('App Print Orders');
  const orderRow = page.locator('tr', { hasText: 'SQP-0002' });
  await orderRow.getByText('DEMO Guest').waitFor();
  await orderRow.getByText('New', { exact: true }).waitFor();
  await page.waitForTimeout(300);
  await shot('45b-app-print-orders');
  await orderRow.getByRole('button', { name: 'Mark ready' }).click();
  await toast('SQP-0002 marked ready for pickup');
  await orderRow.getByText('Ready for pickup').waitFor();
  assert.equal(cloud.state.printOrders[0].status, 'ready');
  step('App print orders: listed from the cloud, marked ready for pickup');


  // Phase 5 customer app: publish a design, a guest designs it on a phone, the booth loads it from the pass code
  await navTo('Customer App');
  await page.getByRole('heading', { name: 'Customer App' }).waitFor();
  await page.getByLabel('App address').fill(`${webUrl}/booth`);
  await page.getByRole('button', { name: 'Save address' }).click();
  await toast('App address saved');
  await page.getByRole('switch', { name: 'Show DEMO Paliton Sunset Strip in the app' }).evaluate((el) => el.click());
  await page.locator('.capp__item', { hasText: 'DEMO Paliton Sunset Strip' }).getByText('In the app', { exact: true }).first().waitFor();
  const packSwitch = page.getByRole('switch', { name: 'Show DEMO Party in the app' });
  for (let i = 0; i < 50 && !(await packSwitch.isEnabled()); i++) await page.waitForTimeout(100);
  await packSwitch.evaluate((el) => el.click()); // a toast can cover the switch
  await page.locator('.capp__item', { hasText: 'DEMO Party' }).getByText('In the app', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Publish to the app' }).click();
  await toast('Customer app updated');
  await page.getByText(/Last published/).waitFor();
  await page.waitForTimeout(300);
  await shot('50-customer-app');
  assert.equal(cloud.state.catalogs.size, 1);
  const published = [...cloud.state.catalogs.values()][0].catalog;
  assert.deepEqual(published.templates.map((t) => t.name), ['DEMO Paliton Sunset Strip']);
  assert.ok(cloud.state.assets.size >= 2, 'design and sticker images uploaded');
  assert.ok(!JSON.stringify(published).includes('data:image/'), 'catalog holds links, not embedded images');
  step('customer app: design and sticker pack published');

  // The guest's phone. Uses the preinstalled Chromium when there is one; otherwise the pass is made over HTTP.
  const chromePath = process.env.SQC_E2E_CHROMIUM ?? '/opt/pw-browsers/chromium';
  let passCode;
  let passToken;
  const designedOnPhone = existsSync(chromePath);
  if (designedOnPhone) {
    const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox'] });
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pshot = (name) => phone.screenshot({ path: join(shots, `${name}.png`) });
    await phone.goto(`${webUrl}/booth.html`);
    await phone.getByRole('heading', { name: 'Design your photo strip before your turn' }).waitFor();
    await pshot('51-app-home');
    await phone.getByRole('button', { name: 'Start my design' }).click();
    await phone.getByRole('heading', { name: 'Choose your design' }).waitFor();
    await phone.locator('.design img').first().waitFor();
    await pshot('52-app-choose');
    await phone.getByRole('button', { name: /DEMO Paliton Sunset Strip/ }).click();
    await phone.getByRole('heading', { name: 'Make it yours' }).waitFor();
    await phone.locator('canvas[aria-label="Preview of your photo strip"]').waitFor();
    await phone.getByRole('button', { name: 'Add Sun sticker' }).click().catch(async () => {
      await phone.getByRole('group', { name: 'Stickers' }).getByRole('button').first().click();
    });
    await phone.getByRole('group', { name: 'Selected sticker' }).getByRole('button', { name: 'Looks good' }).click();
    await phone.getByRole('button', { name: 'DEMO Party' }).click();
    await phone.getByRole('button', { name: 'Add demo sticker sticker' }).click();
    await phone.getByRole('button', { name: 'Looks good' }).click();
    const nameBox = phone.getByLabel('Your name (optional)');
    if (await nameBox.count()) await nameBox.fill('Ana');
    await phone.waitForTimeout(400);
    await pshot('53-app-editor');
    await phone.getByRole('button', { name: 'Save and get my pass' }).click();
    await phone.getByRole('heading', { name: 'Your Session Pass' }).waitFor();
    await phone.getByRole('img', { name: 'Session Pass QR code' }).waitFor();
    passCode = (await phone.locator('.pass__code .code').textContent()).trim();
    passToken = /#p=([A-Za-z0-9_-]+)/.exec(phone.url())[1];
    await phone.waitForTimeout(400);
    await pshot('54-app-pass');
    await browser.close();
  } else {
    console.log('  (no Chromium found for the phone; making the pass over HTTP)');
    const r = await fetch(`${cloud.url}/functions/v1/photobooth/pass`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ design: { templateId: published.templates[0].id, customerName: 'Ana', personalMessage: '', showDate: true, color: null, filter: 'none', stickers: [] } })
    }).then((x) => x.json());
    passCode = r.code;
    passToken = r.token;
  }
  assert.match(passCode, /^[A-Z2-9]{6}$/);
  assert.equal(cloud.state.passes.length, 1);
  assert.ok(!JSON.stringify(cloud.state.passes).includes(passToken), 'cloud keeps only the pass token hash');
  step(`customer app: guest saved a design, Session Pass ${passCode}`);

  // This session is paid after the photos ("Pay before the photos" switched off), so staff can take credits in Sessions.
  await setPayFirst(false);
  await navTo('Launch Photo Booth');
  const kp3 = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk3 = await kp3;
  await kiosk3.getByRole('button', { name: /Scan Session Pass/ }).click();
  await kiosk3.getByRole('heading', { name: 'Scan your Session Pass' }).waitFor();
  await kiosk3.getByRole('button', { name: /Type my pass code/ }).click();
  const codeBox = kiosk3.getByRole('dialog', { name: /Pass code/ }).locator('input');
  await codeBox.fill('ZZZZZZ');
  await kiosk3.getByRole('button', { name: 'Done', exact: true }).click();
  await kiosk3.getByRole('alert').waitFor();
  await kiosk3.screenshot({ path: join(shots, '55-kiosk-pass-scan.png') });
  await kiosk3.getByRole('button', { name: /Type my pass code/ }).click();
  await codeBox.fill(passCode);
  await kiosk3.getByRole('button', { name: 'Done', exact: true }).click();
  await kiosk3.getByRole('alert').waitFor({ state: 'hidden' });
  // The pass chose the strip design, so only the strip product fits and the camera opens straight away.
  await kiosk3.getByRole('button', { name: 'I am ready' }).or(kiosk3.getByRole('alert')).first().waitFor({ timeout: 30_000 });
  if (await kiosk3.getByRole('alert').isVisible()) throw new Error(`pass refused: ${await kiosk3.getByRole('alert').textContent()}`);
  await kiosk3.getByRole('button', { name: 'I am ready' }).click();
  await kiosk3
    .getByRole('heading', { name: 'Make it yours' })
    .waitFor({ timeout: 90_000 })
    .catch(async (e) => {
      await kiosk3.screenshot({ path: join(shots, 'failure-kiosk-pass.png') });
      throw e;
    });
  await kiosk3.waitForTimeout(500);
  await kiosk3.screenshot({ path: join(shots, '56-kiosk-pass-design.png') });
  const placed = Number(await kiosk3.locator('canvas[data-sticker-count]').first().getAttribute('data-sticker-count'));
  if (designedOnPhone) assert.ok(placed >= 3, `stickers from the phone design are on the strip (got ${placed})`);
  await kiosk3.getByRole('button', { name: 'See my print' }).click();
  await kiosk3.getByRole('heading', { name: 'Happy with it?' }).waitFor();
  await kiosk3.getByText('Please pay our staff.').waitFor();
  await kiosk3.getByRole('button', { name: 'More' }).click();
  await kiosk3.getByText('₱400.00').waitFor();
  await kiosk3.getByRole('button', { name: 'Fewer' }).click();
  await kiosk3.getByText('₱200.00').waitFor();
  await kiosk3.getByRole('button', { name: /^(Print|Finish)$/ }).click();
  await kiosk3.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
  const code3 = (await kiosk3.locator('.done__code strong').textContent()).trim();
  await kiosk3.getByRole('button', { name: 'Finish' }).click();
  await kiosk3.getByRole('button', { name: 'Start', exact: true }).waitFor();
  for (let i = 0; i < 5; i++) await kiosk3.getByRole('button', { name: 'Staff' }).dispatchEvent('pointerdown');
  await kiosk3.getByRole('button', { name: /Forgot PIN/ }).click();
  const kclosed3 = kiosk3.waitForEvent('close');
  await kiosk3.getByLabel('Username').fill('owner');
  await kiosk3.getByLabel('Password').fill('demo-password-123');
  await kiosk3.getByRole('button', { name: 'Exit to admin' }).click();
  await kclosed3;
  const pass = cloud.state.passes[0];
  for (let i = 0; i < 50 && !pass.usedAt; i++) await page.waitForTimeout(200);
  assert.ok(pass.usedAt, 'pass marked used after the photo upload');
  const got = await fetch(`${cloud.url}/functions/v1/photobooth/pass?t=${passToken}`).then((x) => x.json());
  assert.equal(got.status, 'used');
  assert.equal(got.photo.status, 'ready');
  assert.equal(got.photo.shortCode, code3);
  step(`customer app: booth loaded pass ${passCode} by code (wrong code refused), session ${code3} linked to the pass, ${placed} stickers placed`);

  // The guest signed in when making the pass, so staff can take the session from their SiquiCrafts credits.
  pass.userId = 'guest-user';
  cloud.state.customerNames.set('guest-user', 'Ana');
  cloud.state.credits.push({ userId: 'guest-user', kind: 'topup', amount: 550 });
  await navTo('Sessions');
  await page.getByRole('button', { name: code3 }).click();
  const dlgC = page.getByRole('dialog', { name: `Session ${code3}` });
  const creditsBox = dlgC.getByTestId('credits-pay');
  if (await creditsBox.waitFor({ timeout: 10_000 }).then(() => true, async () => (await page.screenshot({ path: join(shots, 'failure-credits.png') }), false))) {
    await creditsBox.getByTestId('credits-hint').waitFor();
    await shot('56b-session-credits');
    // Staff no longer charge a Session Pass guest: the guest pays in the app, and the booth picks it up by itself.
    const boothIdC = cloud.state.booths[0].id;
    const sessId = [...cloud.state.sales.values()].find((x) => x.sessionId === pass.sessionId && Number(x.priceCentavos ?? 0) > 0)?.sessionId;
    if (sessId) {
      cloud.state.credits.push({ userId: 'guest-user', kind: 'spend', amount: -180, ref: `${boothIdC}:${sessId}` });
      await dlgC.getByRole('button', { name: 'Close' }).click();
      for (let i = 0; i < 75; i++) {
        await page.waitForTimeout(2000); // the booth checks the cloud every minute
        await page.getByRole('button', { name: code3 }).click();
        await dlgC.getByText('Completed', { exact: true }).waitFor(); // the session has loaded, so its badges are there
        if (await page.getByRole('dialog', { name: `Session ${code3}` }).locator('.badge', { hasText: 'Paid · Credits' }).isVisible().catch(() => false)) break;
        await page.getByRole('dialog', { name: `Session ${code3}` }).getByRole('button', { name: 'Close' }).click();
      }
      // The badge, not the hint text that also mentions "Paid · Credits".
      await dlgC.locator('.badge', { hasText: 'Paid · Credits' }).waitFor();
      assert.equal(cloud.state.credits.filter((x) => x.kind === 'spend').length, 1);
      await dlgC.getByRole('button', { name: 'Give credits back' }).click();
      await toast('Marked not paid');
      assert.equal(cloud.state.credits.filter((x) => x.kind === 'refund').length, 1);
      step(`credits: guest paid session ${code3} in the app, booth showed Paid · Credits by itself, then given back`);
      // The guest's personal pay QR from the app (typed here, as the booth camera is fake in tests).
      const { createHash } = await import('node:crypto');
      cloud.state.payCodes.push({ codeHash: createHash('sha256').update('K7Q2MX9P').digest('hex'), userId: 'guest-user', expiresAt: new Date(Date.now() + 300e3).toISOString(), usedRef: null });
      await creditsBox.getByTestId('scan-pay-qr').click();
      const scan = dlgC.getByTestId('pay-qr-scan');
      await scan.getByLabel('Or type the code').fill('k7q2-mx9p');
      await scan.getByRole('button', { name: 'Use code' }).click();
      await creditsBox.getByText('550 credits').waitFor();
      await shot('56c-session-pay-qr');
      await creditsBox.getByRole('button', { name: /^Pay \d+ credits$/ }).click();
      await toast('Paid with credits');
      // The badge, not the hint text that also mentions "Paid · Credits".
      await dlgC.locator('.badge', { hasText: 'Paid · Credits' }).waitFor();
      assert.ok(cloud.state.payCodes[0].usedRef, 'pay code claimed for this session');
      step(`credits: session ${code3} paid with the guest's pay QR code`);
    } else step(`credits: balance shown for session ${code3} (session has no price, so no pay button)`);
  } else throw new Error('credits box not shown for a Session Pass session');
  await dlgC.getByRole('button', { name: 'Close' }).click();
  await setPayFirst(true);

  // A guest creates their own design from scratch (keeps the strip's photo slots, built-in art only).
  assert.equal(published.ownDesigns, true, 'Create my own is on by default');
  if (designedOnPhone) {
    const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox'] });
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const pshot = (name) => phone.screenshot({ path: join(shots, `${name}.png`) });
    await phone.goto(`${webUrl}/booth.html`);
    await phone.getByRole('button', { name: 'Start my design' }).click();
    await phone.getByRole('button', { name: /Create my own/ }).click();
    await phone.getByRole('heading', { name: 'Pick your photo layout' }).waitFor();
    await phone.locator('canvas.design__thumb').first().waitFor();
    await pshot('57-app-own-layout');
    await phone.getByRole('button', { name: /\d+ photos?/ }).first().click();
    await phone.getByRole('heading', { name: 'Create your own' }).waitFor();
    await phone.locator('canvas[aria-label="Preview of your photo strip"]').waitFor();
    await phone.getByRole('group', { name: 'Background style' }).getByRole('button', { name: 'Dots' }).click();
    await phone.getByRole('button', { name: 'Pattern color #F2A541' }).click();
    await phone.getByRole('group', { name: 'Photo shape' }).getByRole('button', { name: 'Oval' }).click();
    await phone.getByRole('button', { name: 'Frame color #FFFFFF' }).click();
    await phone.getByRole('button', { name: '+ Add text' }).click();
    const textBox = phone.getByRole('group', { name: 'Selected text' }).getByRole('textbox', { name: 'Text', exact: true });
    await textBox.fill('Ana & Ben 2026');
    await phone.getByRole('group', { name: 'Font' }).getByRole('button', { name: 'Bold' }).click();
    await phone.getByRole('group', { name: 'Selected text' }).getByRole('button', { name: 'Looks good' }).click();
    await phone.waitForTimeout(400);
    await pshot('58-app-own-editor');
    await phone.getByRole('button', { name: 'Save and get my pass' }).click();
    await phone.getByRole('heading', { name: 'Your Session Pass' }).waitFor();
    await phone.getByRole('heading', { name: 'Your design: My own design' }).waitFor();
    const ownCode = (await phone.locator('.pass__code .code').textContent()).trim();
    await phone.waitForTimeout(400);
    await pshot('59-app-own-pass');
    await browser.close();
    const ownPass = cloud.state.passes.find((x) => x.code === ownCode);
    assert.equal(ownPass.design.own.background, 'dots');
    assert.deepEqual(ownPass.design.own.texts.map((t) => t.text), ['Siquijor', 'Ana & Ben 2026']);

    await navTo('Launch Photo Booth');
    const kp4 = app.waitForEvent('window');
    await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
    const kiosk4 = await kp4;
    await kiosk4.getByRole('button', { name: /Scan Session Pass/ }).click();
    await kiosk4.getByRole('button', { name: /Type my pass code/ }).click();
    await kiosk4.getByRole('dialog', { name: /Pass code/ }).locator('input').fill(ownCode);
    await kiosk4.getByRole('button', { name: 'Done', exact: true }).click();
    await kiosk4.getByRole('heading', { name: 'Pay first' }).or(kiosk4.getByRole('alert')).first().waitFor({ timeout: 30_000 });
    if (await kiosk4.getByRole('alert').isVisible()) throw new Error(`own pass refused: ${await kiosk4.getByRole('alert').textContent()}`);
    // The guest pays with credits: an unknown code is refused, the code from their app opens the camera
    const { createHash } = await import('node:crypto');
    cloud.state.payCodes.push({ codeHash: createHash('sha256').update('P4Y2F7RS').digest('hex'), userId: 'guest-user', expiresAt: new Date(Date.now() + 300e3).toISOString(), usedRef: null });
    const typePayCode = async (text) => {
      await kiosk4.getByRole('button', { name: 'Type my pay code' }).click();
      await kiosk4.getByRole('dialog', { name: /Pay code/ }).locator('input').fill(text);
      await kiosk4.getByRole('button', { name: 'Done', exact: true }).click();
    };
    await typePayCode('ZZZZ2222');
    await kiosk4.getByText('This code is not known').waitFor();
    await kiosk4.screenshot({ path: join(shots, '59b-kiosk-pay-credits.png') });
    const spends = () => cloud.state.credits.filter((x) => x.kind === 'spend').length;
    const before = spends();
    await typePayCode('P4Y2F7RS');
    await kiosk4.getByRole('button', { name: 'I am ready' }).waitFor({ timeout: 30_000 });
    assert.equal(spends(), before + 1, 'credits taken once, before the camera');
    await kiosk4.getByRole('button', { name: 'I am ready' }).click();
    await kiosk4.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 90_000 });
    // Name and message belong to the original artwork, so an own design does not offer them.
    assert.equal(await kiosk4.getByText('Your name', { exact: false }).count(), 0);
    await kiosk4.waitForTimeout(500);
    await kiosk4.screenshot({ path: join(shots, '60-kiosk-own-design.png') });
    await kiosk4.getByRole('button', { name: 'See my print' }).click();
    await kiosk4.getByRole('heading', { name: 'Happy with it?' }).waitFor();
    await kiosk4.getByRole('button', { name: /^(Print|Finish)$/ }).click();
    await kiosk4.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
    const code4 = (await kiosk4.locator('.done__code strong').textContent()).trim();
    await kiosk4.getByRole('button', { name: 'Finish' }).click();
    await kiosk4.getByRole('button', { name: 'Start', exact: true }).waitFor();
    for (let i = 0; i < 5; i++) await kiosk4.getByRole('button', { name: 'Staff' }).dispatchEvent('pointerdown');
    await kiosk4.getByRole('button', { name: /Forgot PIN/ }).click();
    const kclosed4 = kiosk4.waitForEvent('close');
    await kiosk4.getByLabel('Username').fill('owner');
    await kiosk4.getByLabel('Password').fill('demo-password-123');
    await kiosk4.getByRole('button', { name: 'Exit to admin' }).click();
    await kclosed4;
    step(`customer app: guest created their own design (pass ${ownCode}), booth printed it as session ${code4}`);
  }

  // Event layouts: a 4R landscape design from the library, used only at its event, photographed and printed turned to the paper
  await navTo('Template Library');
  await page.getByRole('tab', { name: 'Templates' }).click();
  await page.getByRole('button', { name: 'New template' }).first().click();
  await page.getByLabel('Template name').fill('DEMO Landscape Event');
  await page.getByLabel('Print size').selectOption({ label: '4R photo (4×6 in)' });
  await page.getByRole('heading', { name: 'Event layouts · 4R Landscape' }).waitFor();
  await page.getByRole('heading', { name: 'Event layouts · 4R Portrait' }).waitFor();
  await page.getByRole('radio', { name: /Hero \+ Three/ }).click();
  await page.getByText('Private: guests see these only at events you add them to').first().waitFor();
  await page.waitForTimeout(1500);
  await page.getByRole('heading', { name: 'Event layouts · 4R Landscape' }).scrollIntoViewIfNeeded();
  await shot('61-event-layouts');
  await page.getByRole('button', { name: 'Create and open editor' }).click();
  await page.getByRole('heading', { name: 'DEMO Landscape Event' }).waitFor();
  await page.waitForTimeout(500);
  await shot('62-event-layout-editor');
  const call = async (channel, input) => {
    const r = await page.evaluate(([c, i]) => window.siquicrafts.invoke(c, i), [channel, input]);
    assert.ok(r.ok, `${channel}: ${JSON.stringify(r)}`);
    return r.data;
  };
  const landscape = (await call('templates:list', { collectionId: 'all', status: 'current', search: 'DEMO Landscape Event' }))[0];
  assert.deepEqual([landscape.visibility, landscape.orientation, landscape.photoSlots], ['private', 'landscape', 4]);
  await call('templates:setStatus', { id: landscape.id, status: 'enabled' });
  assert.ok(!(await call('templates:available')).some((t) => t.id === landscape.id), 'event layout is not offered in Tourist Mode');
  const inApp = (await call('customerApp:status')).templates.find((t) => t.id === landscape.id);
  assert.equal(inApp.eligible, false, 'event layout cannot go to the customer app');

  // The library says why an enabled design is not on the booth
  const strips = (await call('products:list', { includeArchived: false })).find((p) => p.name === 'DEMO 2×6 strip');
  await call('products:setStatus', { id: strips.id, status: 'inactive' });
  await navTo('Overview');
  await navTo('Template Library');
  await page.locator('.tpl-card', { hasText: 'DEMO Landscape Event' }).getByText('Not on the booth: it is private and not in any event.').waitFor();
  const unsold = page.getByText('Not on the booth: no product on sale for 2×6 in photo strip.').first();
  await unsold.scrollIntoViewIfNeeded();
  await shot('62b-not-on-the-booth');
  await unsold.getByRole('link', { name: 'Open Products' }).click();
  await page.getByRole('button', { name: 'Put DEMO 2×6 strip on sale' }).click();
  await toast('Product is on sale');
  await navTo('Template Library');
  await page.locator('.tpl-card').first().waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.getByText('no product on sale').count(), 0, 'nothing is held back once the product is on sale');
  // Suggested templates: every group sees every design, the ones ticked for the group come first
  const stripCard = page.locator('.tpl-card', { hasText: 'Public' }).filter({ hasText: 'Enabled' }).first();
  const firstName = (await stripCard.locator('.tpl-card__name').textContent()).trim();
  const original = (await call('templates:list', { collectionId: 'all', status: 'enabled', search: firstName }))[0];
  const couples = await call('templates:duplicate', { id: original.id });
  await call('templates:rename', { id: couples.id, name: 'DEMO Couples Strip' });
  await call('templates:setStatus', { id: couples.id, status: 'enabled' });
  await navTo('Overview');
  await navTo('Template Library');
  await page.getByRole('group', { name: 'Suggest DEMO Couples Strip for' }).getByRole('button', { name: 'Couple' }).click();
  await toast('Suggested for Couple');
  await page.locator('.tpl-card', { hasText: 'DEMO Couples Strip' }).scrollIntoViewIfNeeded();
  await shot('62d-suggest-for');
  await navTo('Launch Photo Booth');
  const kp6 = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk6 = await kp6;
  await kiosk6.getByRole('button', { name: 'Start', exact: true }).click();
  const designNames = async (group) => {
    await kiosk6.getByRole('button', { name: new RegExp(`^${group}`) }).click();
    await kiosk6.getByRole('heading', { name: 'Choose your design' }).waitFor();
    return (await kiosk6.locator('.tchoice__name').allTextContents()).map((x) => x.trim());
  };
  const forFamily = await designNames('Family');
  assert.equal(await kiosk6.getByText('Suggested').count(), 0, 'nothing is suggested to a group without a tick');
  await kiosk6.getByRole('button', { name: 'Back' }).click();
  const forCouple = await designNames('Couple');
  assert.equal(forCouple[0], 'DEMO Couples Strip');
  assert.deepEqual([...forCouple].sort(), [...forFamily].sort(), 'every group sees every design');
  assert.equal(await kiosk6.getByText('Suggested').count(), 1);
  await kiosk6.getByRole('button', { name: 'Use DEMO Couples Strip' }).waitFor();
  await kiosk6.waitForTimeout(800);
  await kiosk6.screenshot({ path: join(shots, '62e-kiosk-suggested.png') });
  await kiosk6.getByRole('button', { name: 'Back' }).click();
  await kiosk6.getByRole('button', { name: 'Back' }).click();
  await kiosk6.getByRole('button', { name: 'Start', exact: true }).waitFor();
  const kclosed6 = kiosk6.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/kiosk')).destroy());
  await kclosed6;
  await call('templates:setStatus', { id: couples.id, status: 'disabled' });
  step('suggested templates come first for their group, and no design is hidden');

  const { id: _id, status: _s, createdAt: _c, updatedAt: _u, archivedAt: _a, ...draft } = await call('events:defaults');
  const wedding = await call('events:create', { ...draft, name: 'DEMO Santos Reyes Wedding', booth: { photoCount: 'fixed', extraShots: 0, prints: 'products', passportStamp: true, publicTemplates: true } });
  await call('events:setTemplates', { id: wedding.id, templateIds: [landscape.id] });
  const r4product = (await call('products:list', { includeArchived: false })).find((p) => p.name === 'DEMO 4R photo');
  await call('events:setProducts', { id: wedding.id, productIds: [r4product.id] });
  const testPrinter = (await call('printers:list'))[0];
  await call('printers:setRoutes', { scope: wedding.id, routes: [{ formatId: landscape.formatId, printerId: testPrinter.id }] });
  await call('events:setStatus', { id: wedding.id, status: 'active' });
  await call('mode:set', { mode: 'event', eventId: wedding.id });
  await navTo('Launch Photo Booth');
  const kp5 = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk5 = await kp5;
  await kiosk5.getByRole('button', { name: 'Start', exact: true }).click();
  await staffPays(kiosk5, 'GCash');
  await kiosk5.getByRole('button', { name: 'I am ready' }).waitFor();
  assert.equal(await kiosk5.getByRole('button', { name: 'Back' }).count(), 0, 'a paid guest cannot go back by accident');
  // The booth screen reloads before the first photo: the payment is kept, and only staff can continue it.
  await kiosk5.reload();
  await kiosk5.getByText('Your payment is safe.').waitFor();
  await kiosk5.screenshot({ path: join(shots, '62b-kiosk-paid-continue.png') });
  await kiosk5.getByRole('button', { name: 'Yes, continue' }).click();
  await typePin(kiosk5, '2468');
  await kiosk5.getByRole('button', { name: 'Continue', exact: true }).click();
  await kiosk5.getByRole('button', { name: 'I am ready' }).click();
  await kiosk5.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 90_000 });
  await kiosk5.waitForTimeout(500);
  await kiosk5.screenshot({ path: join(shots, '63-kiosk-landscape.png') });
  await kiosk5.getByRole('button', { name: 'See my print' }).click();
  await kiosk5.getByRole('heading', { name: 'Happy with it?' }).waitFor();
  await kiosk5.getByRole('button', { name: /^(Print|Finish)$/ }).click();
  await kiosk5.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
  const done5 = (await call('sessions:list', { status: 'completed', eventId: wedding.id, search: '', withPhotos: true, limit: 5, offset: 0 })).items[0];
  const isLandscapeJob = (j) => !j.test && j.rotate;
  assert.ok(!printLogs().some(isLandscapeJob), 'nothing printed on its side before');
  await call('print:session', { sessionId: done5.id, reprint: true, copies: 1 });
  for (let i = 0; i < 50 && !printLogs().some(isLandscapeJob); i++) await page.waitForTimeout(200);
  const landscapeJob = printLogs().find(isLandscapeJob);
  assert.ok(landscapeJob, 'landscape print is turned to match the paper');
  assert.deepEqual(pngSize(landscapeJob.imagePath), [1800, 1200]);
  copyFileSync(landscapeJob.imagePath, join(shots, '64-landscape-print.png'));
  step('event layouts: 4R landscape design private to its event, photographed and printed turned to the paper');

  await app.close();
  await cloud.close();
  web.close();
  console.log('E2E templates test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  try {
    for (const w of app.windows()) await w.screenshot({ path: join(shots, `failure-tpl-${Date.now()}.png`) });
  } catch {}
  await app.close().catch(() => {});
  await cloud.close().catch(() => {});
  web.close();
  process.exit(1);
}
