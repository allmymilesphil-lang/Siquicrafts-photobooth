// End-to-end test for event setup: details, print designs (format, layout, theme, text, logo), updates after a change, and duplicate.
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const files = mkdtempSync(join(tmpdir(), 'sqc-e2e-design-art-'));
const env = { ...process.env, SQC_USER_DATA: mkdtempSync(join(tmpdir(), 'sqc-e2e-designs-')), SQC_E2E_DIALOG_DIR: files };
delete env.NODE_OPTIONS;
delete env.SQC_DEV;
const app = await electron.launch({ args: ['--no-sandbox', '.'], env });
const step = (s) => console.log(`✓ ${s}`);

try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1600, height: 1000 });
  page.setDefaultTimeout(8000);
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
  await art('logo', 300, 200, 'decoration');
  const pick = (name) => app.evaluate((_e, f) => void (process.env.SQC_E2E_PICK_FILE = f), join(files, `${name}.png`));
  const upload = async (name, button) => {
    await pick(name);
    await page.getByRole('button', { name: button, exact: true }).click();
  };

  const invoke = (channel, input) =>
    page.evaluate(async ([c, i]) => {
      const r = await window.siquicrafts.invoke(c, i);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.data;
    }, [channel, input]);

  // A theme to use
  await navTo('Event Themes');
  await page.getByRole('button', { name: 'New theme' }).click();
  await page.getByLabel('Theme name').fill('DEMO Garden');
  await upload('bg', 'Upload background');
  await page.getByRole('button', { name: 'Replace background' }).waitFor();
  await upload('frame', 'Upload overlay');
  await page.getByRole('button', { name: 'Replace overlay' }).waitFor();
  await page.getByRole('button', { name: 'Create theme' }).click();
  await toast('Theme created');

  // Event with its details and logo
  await navTo('Events');
  await page.getByRole('button', { name: /New event|Create event/ }).first().click();
  await page.getByLabel('Event name').fill('DEMO Santos Reyes Wedding');
  await page.getByLabel('Event date').fill('2027-02-14');
  await page.getByLabel('Location').fill('DEMO Beach Hall');
  await page.getByLabel("Bride's name").fill('Ana');
  await page.getByLabel("Groom's name").fill('Ben');
  await page.getByLabel('Message or dedication').fill('Thank you for celebrating with us');
  await pick('logo');
  await page.locator('.asset-picker', { hasText: 'Event or client logo' }).getByRole('button', { name: 'Import' }).click();
  await toast('Imported logo.png');
  await page.locator('.savebar').getByRole('button', { name: 'Create event' }).click();
  await toast('Event created as a draft');
  await page.getByText('No designs yet').waitFor();
  await page.getByText('Names and message on prints').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot('70-event-details');
  step('event: names, message, venue, date and logo saved');

  // Landscape design with the theme
  await page.getByRole('button', { name: 'Add design' }).click();
  const preview = page.locator('.theme-preview__stage img');
  await preview.waitFor();
  const changed = async (what, act) => {
    const before = await preview.getAttribute('src');
    await act();
    await page.waitForFunction((b) => document.querySelector('.theme-preview__stage img')?.getAttribute('src') !== b, before, { timeout: 8000 }).catch(() => assert.fail(`preview did not change: ${what}`));
  };
  await changed('layout', () => page.getByRole('radio', { name: /Hero \+ Two/ }).click());
  await changed('theme', () => page.getByLabel('Theme', { exact: true }).selectOption({ label: 'DEMO Garden · Wedding' }));
  assert.equal(await page.getByLabel('Headline').inputValue(), 'couple', 'starts with the names that are filled in');
  await changed('venue', () => page.locator('.toggle', { hasText: 'Venue' }).click());
  await changed('font', () => page.getByLabel('Font').selectOption({ label: 'Dancing Script' }));
  await changed('text color', () => page.getByLabel('Text color').first().selectOption('accent'));
  await changed('alignment', () => page.getByRole('button', { name: 'Left', exact: true }).click());
  await changed('text position', () => page.getByLabel('Move text left or right').fill('10'));
  await changed('logo position', () => page.getByLabel('Logo position').selectOption('top-left'));
  await changed('logo size', () => page.getByLabel('Logo width (% of print)').fill('12'));
  await page.evaluate(() => document.querySelector('.admin__content')?.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await shot('71-event-design-top');
  await page.getByText('4. Text style and position').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot('72-event-design-text');
  await page.getByRole('button', { name: 'Add to event' }).click();
  await toast('Design added to the event');
  step('design: format, layout, theme, text style, position and logo, each shown in the preview');

  // Strip design: starts like the first one, without a theme (the theme has landscape artwork only)
  await page.getByRole('button', { name: 'Add design' }).click();
  await preview.waitFor();
  await page.getByText('Classic Photo Strip', { exact: true }).click();
  await page.getByRole('radio', { name: /Four photo strip/ }).click();
  assert.equal(await page.getByLabel('Font').inputValue(), 'Dancing Script Variable');
  assert.equal(await page.getByLabel('Theme', { exact: true }).inputValue(), '');
  await page.getByLabel('Logo position').selectOption('beside');
  await page.waitForTimeout(800);
  await shot('73-event-design-strip');
  await page.getByRole('button', { name: 'Add to event' }).click();
  await page.locator('.design-card').nth(1).waitFor();
  await page.getByText('Print designs', { exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot('74-event-designs');

  // Changing the event updates its designs
  const words = async (eventId) => {
    const out = [];
    for (const d of await invoke('eventDesigns:list', { eventId })) {
      const t = await invoke('templates:get', { id: d.templateId });
      out.push([d.templateId, t.currentVersion, t.layout.layers.filter((l) => l.type === 'text').map((l) => l.text)]);
    }
    return out;
  };
  const [event] = await invoke('events:list', { status: 'all', search: 'DEMO Santos' });
  assert.deepEqual((await words(event.id)).map((w) => w[2][0]), ['Ana & Ben', 'Ana & Ben']);
  await page.getByLabel("Bride's name").fill('Maria Cristina Alessandra');
  assert.ok(await page.getByRole('button', { name: 'Add design' }).isDisabled(), 'save first');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await toast('Event saved and 2 designs updated');
  const after = await words(event.id);
  assert.deepEqual(after.map((w) => w[2][0]), ['Maria Cristina Alessandra & Ben', 'Maria Cristina Alessandra & Ben']);
  await page.locator('.design-grid').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await shot('75-event-designs-long-name');
  await page.getByLabel('Internal notes').fill('DEMO note');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.locator('.toast', { hasText: /^Event saved$/ }).first().waitFor();
  assert.deepEqual(await words(event.id), after, 'nothing is redone when the prints stay the same');
  step('changing a name updates every design; other changes leave them alone');

  // Duplicate, then change the copy only
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await toast('Event duplicated');
  await page.getByRole('heading', { name: 'DEMO Santos Reyes Wedding (copy)' }).waitFor();
  assert.equal(await page.locator('.design-card').count().then(async (n) => n || (await page.locator('.design-card').first().waitFor(), page.locator('.design-card').count())), 2);
  await page.getByLabel('Event name').fill('DEMO Cruz Lim Wedding');
  await page.getByLabel("Bride's name").fill('Carla');
  await page.getByLabel("Groom's name").fill('Leo');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await toast('Event saved and 2 designs updated');
  const [copy] = await invoke('events:list', { status: 'all', search: 'DEMO Cruz' });
  assert.deepEqual((await words(copy.id)).map((w) => w[2][0]), ['Carla & Leo', 'Carla & Leo']);
  assert.deepEqual(await words(event.id), after, 'the original event is untouched');
  assert.deepEqual(await invoke('templates:list', { collectionId: 'all', status: 'all', search: 'DEMO' }), [], 'event designs stay out of the library');

  // Edit and remove
  await page.getByRole('button', { name: 'Edit Hero + Two' }).click();
  await page.getByRole('heading', { name: 'Edit design' }).waitFor();
  assert.equal(await page.getByLabel('Logo width (% of print)').inputValue(), '12');
  await page.getByRole('button', { name: 'Save design' }).click();
  await toast('Design saved');
  await page.getByRole('button', { name: 'Remove Four photo strip' }).click();
  await page.getByRole('button', { name: 'Remove design' }).click();
  await toast('Design removed');
  assert.equal(await page.locator('.design-card').count(), 1);
  step('duplicated event has its own designs; edit and remove work');

  await app.close();
  console.log('E2E event designs test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  for (const w of app.windows()) await w.screenshot({ path: join(shots, 'failure-designs.png') }).catch(() => {});
  await app.close().catch(() => {});
  process.exit(1);
}
