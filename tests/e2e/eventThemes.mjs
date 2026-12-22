// End-to-end test for event categories and themes: upload artwork, preview on layouts, save, and use a theme in a new template.
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const files = mkdtempSync(join(tmpdir(), 'sqc-e2e-theme-art-'));
const env = { ...process.env, SQC_USER_DATA: mkdtempSync(join(tmpdir(), 'sqc-e2e-themes-')), SQC_E2E_DIALOG_DIR: files };
delete env.NODE_OPTIONS;
delete env.SQC_DEV;
const app = await electron.launch({ args: ['--no-sandbox', '.'], env });
const step = (s) => console.log(`✓ ${s}`);

try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 1000 });
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const toast = (t) => page.locator('.toast', { hasText: t }).first().waitFor();
  const navTo = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  await page.getByLabel('Your name').fill('Demo Owner');
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await page.getByLabel('Confirm password').fill('demo-password-123');
  await page.getByLabel('Kiosk exit PIN').fill('2468');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();

  // Plain test shapes drawn here, standing in for the artwork SiquiCrafts uploads.
  const art = async (name, w, h, kind) => {
    const url = await page.evaluate(
      ([w, h, kind]) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const x = c.getContext('2d');
        if (kind === 'background') (x.fillStyle = '#CFE8D8'), x.fillRect(0, 0, w, h);
        if (kind === 'overlay') (x.strokeStyle = '#B8860B'), (x.lineWidth = 24), x.strokeRect(24, 24, w - 48, h - 48);
        if (kind === 'decoration') (x.fillStyle = '#EC3F7C'), x.beginPath(), x.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 7), x.fill();
        return c.toDataURL('image/png');
      },
      [w, h, kind]
    );
    writeFileSync(join(files, `${name}.png`), Buffer.from(url.split(',')[1], 'base64'));
  };
  await art('bg', 1800, 1200, 'background');
  await art('frame', 1800, 1200, 'overlay');
  await art('strip-frame', 600, 1800, 'overlay');
  await art('flower', 400, 200, 'decoration');
  const pick = (name) => app.evaluate((_e, f) => void (process.env.SQC_E2E_PICK_FILE = f), join(files, `${name}.png`));
  const upload = async (name, button) => {
    await pick(name);
    await page.getByRole('button', { name: button, exact: true }).click();
  };

  // Categories
  await navTo('Event Themes');
  await page.getByText('No themes yet').waitFor();
  await page.getByRole('tab', { name: 'Categories' }).click();
  await page.getByText('Baptism / Christening').waitFor();
  assert.equal(await page.locator('.cat-row').count(), 12);
  await page.getByRole('button', { name: 'Add category' }).click();
  await page.getByLabel('Category name').fill('DEMO Pet Party');
  await page.getByRole('dialog').getByRole('button', { name: 'Add category' }).click();
  await toast('Category added');
  await page.getByRole('button', { name: 'Remove DEMO Pet Party' }).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Remove Other Celebrations' }).isDisabled());
  await page.waitForTimeout(300);
  await shot('65-event-categories');
  await page.getByRole('button', { name: 'Remove DEMO Pet Party' }).click();
  await page.getByRole('button', { name: 'Remove category' }).click();
  await toast('Category removed');
  step('event categories: 12 to start, add and remove');

  // Theme
  await page.getByRole('tab', { name: 'Themes' }).click();
  await page.getByRole('button', { name: 'New theme' }).click();
  await page.getByLabel('Theme name').fill('DEMO Garden');
  const preview = page.locator('.theme-preview__stage img');
  await preview.waitFor();
  const plain = await preview.getAttribute('src');
  await upload('strip-frame', 'Upload overlay');
  await toast('needs the shape of 1800×1200 px');
  await upload('bg', 'Upload overlay').then(() => page.getByRole('button', { name: 'Replace overlay' }).waitFor());
  await upload('frame', 'Replace overlay');
  await upload('bg', 'Upload background');
  await page.getByRole('button', { name: 'Replace background' }).waitFor();
  await upload('flower', 'Upload decoration');
  await page.getByLabel('Decoration position').selectOption('top-right');
  await upload('bg', 'Upload cover image');
  await page.getByRole('button', { name: 'Replace cover image' }).waitFor();
  await page.getByLabel('Text color', { exact: true }).fill('#7A1F3D');
  await page.waitForTimeout(800);
  assert.notEqual(await preview.getAttribute('src'), plain, 'uploads show in the preview before saving');
  await page.getByLabel('Layout', { exact: true }).selectOption({ label: 'Hero + Three' });
  await page.waitForTimeout(800);
  await shot('66-theme-editor');
  await page.getByRole('button', { name: 'Create theme' }).click();
  await toast('Theme created');
  await page.getByText('Works with 4R Landscape').waitFor();
  await page.getByRole('link', { name: 'Event Themes' }).first().click();
  await page.locator('.theme-card', { hasText: 'DEMO Garden' }).waitFor();
  await page.waitForTimeout(400);
  await shot('67-themes');
  step('event theme: wrong-shape overlay refused, artwork previewed before saving, saved with cover');

  // A new template from an event layout with the theme
  await navTo('Template Library');
  await page.getByRole('button', { name: 'New template' }).first().click();
  await page.getByLabel('Template name').fill('DEMO Garden six');
  await page.getByLabel('Print size').selectOption({ label: '4R photo (4×6 in)' });
  await page.getByLabel('Event theme').selectOption({ label: 'DEMO Garden' });
  assert.equal(await page.getByRole('heading', { name: 'Event layouts · 4R Portrait' }).count(), 0, 'only formats with artwork are offered');
  await page.getByRole('radio', { name: /Six Memories/ }).click();
  await page.waitForTimeout(1500);
  await shot('68-new-template-theme');
  await page.getByRole('button', { name: 'Create and open editor' }).click();
  await page.getByRole('heading', { name: 'DEMO Garden six' }).waitFor();
  await page.waitForTimeout(600);
  await shot('69-theme-in-editor');
  const made = await page.evaluate(async () => {
    const list = await window.siquicrafts.invoke('templates:list', { collectionId: 'all', status: 'current', search: 'DEMO Garden six' });
    return (await window.siquicrafts.invoke('templates:get', { id: list.data[0].id })).data;
  });
  assert.equal(made.visibility, 'private');
  assert.deepEqual(made.layout.layers.filter((l) => l.type === 'image').map((l) => l.role), ['background', 'overlay', 'decoration']);
  assert.equal(made.layout.layers.filter((l) => l.type === 'photo').length, 6);
  step('event theme used with a photo layout in a new private template');

  await app.close();
  console.log('E2E event themes test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  for (const w of app.windows()) await w.screenshot({ path: join(shots, 'failure-themes.png') }).catch(() => {});
  await app.close().catch(() => {});
  process.exit(1);
}
