// End-to-end test of the whole event workflow: create event, format, layout, upload artwork, personalize, capture, preview, print, dashboard.
import { _electron as electron } from 'playwright-core';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const files = mkdtempSync(join(tmpdir(), 'sqc-e2e-flow-files-'));
const env = { ...process.env, SQC_USER_DATA: mkdtempSync(join(tmpdir(), 'sqc-e2e-flow-')), SQC_E2E_DIALOG_DIR: files, SQC_E2E_FAKE_CAMERA: '1', SQC_E2E_PRINT_LOG: '1' };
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
  page.setDefaultTimeout(10_000);
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
  const toast = (t) => page.locator('.toast', { hasText: t }).first().waitFor();
  const navTo = (name) => page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  const printLogs = () => readdirSync(files).filter((f) => f.startsWith('print-')).sort().map((f) => JSON.parse(readFileSync(join(files, f), 'utf8')));
  const waitPrints = async (n) => {
    for (let i = 0; i < 60 && printLogs().length < n; i++) await page.waitForTimeout(200);
    assert.equal(printLogs().length, n);
    return printLogs()[n - 1];
  };
  const invoke = (channel, input) =>
    page.evaluate(async ([c, i]) => {
      const r = await window.siquicrafts.invoke(c, i);
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.data;
    }, [channel, input]);
  await page.getByLabel('Your name').fill('Demo Owner');
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await page.getByLabel('Confirm password').fill('demo-password-123');
  await page.getByLabel('Kiosk exit PIN').fill('2468');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();

  // Plain test shape drawn here, standing in for the artwork SiquiCrafts uploads.
  const art = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1800;
    c.height = 1200;
    const x = c.getContext('2d');
    x.fillStyle = '#CFE8D8';
    x.fillRect(0, 0, 1800, 1200);
    return c.toDataURL('image/png').split(',')[1];
  });
  writeFileSync(join(files, 'bg.png'), Buffer.from(art, 'base64'));
  await app.evaluate((_e, f) => void (process.env.SQC_E2E_PICK_FILE = f), join(files, 'bg.png'));

  // Create Event
  await navTo('Events');
  await page.getByRole('button', { name: /New event|Create event/ }).first().click();
  await page.getByLabel('Event name').fill('DEMO Santos Reyes Wedding');
  await page.getByLabel('Event category').selectOption({ label: 'Wedding' });
  await page.getByLabel('Event date').fill('2027-02-14');
  await page.getByLabel('Prints per session').fill('2');
  await page.locator('.savebar').getByRole('button', { name: 'Create event' }).click();
  await toast('Event created as a draft');
  const [event] = await invoke('events:list', { status: 'all', search: 'DEMO Santos' });
  step('create event');

  // Upload artwork: a theme for the event's category
  await navTo('Event Themes');
  await page.getByRole('button', { name: 'New theme' }).click();
  await page.getByLabel('Theme name').fill('DEMO Garden');
  await page.getByRole('button', { name: 'Upload background', exact: true }).click();
  await page.getByRole('button', { name: 'Replace background' }).waitFor();
  await page.getByRole('button', { name: 'Create theme' }).click();
  await toast('Theme created');
  step('upload artwork');

  // Format, layout, theme and personal details
  await navTo('Events');
  await page.getByRole('link', { name: 'DEMO Santos Reyes Wedding', exact: true }).click();
  await page.getByLabel("Bride's name").fill('Ana');
  await page.getByLabel("Groom's name").fill('Ben');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await toast('Event saved');
  await page.getByRole('button', { name: 'Add design' }).click();
  await page.locator('.theme-preview__stage img').waitFor();
  await page.getByText('4R Landscape', { exact: true }).click();
  await page.getByRole('radio', { name: /Hero \+ Two/ }).click();
  await page.getByLabel('Theme', { exact: true }).selectOption({ label: 'DEMO Garden · Wedding' });
  await page.getByLabel('Font').selectOption({ label: 'Dancing Script' });
  await page.waitForTimeout(600);
  await shot('90-workflow-design');
  await page.getByRole('button', { name: 'Add to event' }).click();
  await toast('Design added to the event');
  step('choose format, layout and theme, and personalize');

  await navTo('Print Manager');
  await page.getByRole('button', { name: 'Add Test printer (automated tests)' }).click();
  await toast('Printer added');
  await page.getByLabel('Printer for 4R photo (4×6 in)').selectOption({ index: 1 });
  await toast('Printer choice saved');

  // Capture, preview and print at the booth
  const runSession = async (eventId, name) => {
    await invoke('mode:set', { mode: 'event', eventId });
    await navTo('Launch Photo Booth');
    const opened = app.waitForEvent('window');
    await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
    const kiosk = await opened;
    kiosk.setDefaultTimeout(15_000);
    await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
    await kiosk.getByText(/3 photos/).first().waitFor();
    await kiosk.getByRole('button', { name: 'I am ready' }).click();
    await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 120_000 });
    await kiosk.waitForTimeout(500);
    if (name) await kiosk.screenshot({ path: join(shots, `${name}.png`) });
    await kiosk.getByRole('button', { name: 'See my print' }).click();
    await kiosk.getByRole('heading', { name: 'Happy with it?' }).waitFor();
    await kiosk.getByRole('button', { name: /^(Print|Finish)$/ }).click();
    await kiosk.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
    const s = (await invoke('sessions:list', { status: 'completed', eventId, search: '', withPhotos: true, limit: 5, offset: 0 })).items[0];
    if (!(await invoke('print:sessionJobs', { id: s.id })).length) await invoke('print:session', { sessionId: s.id, reprint: false });
    if (!kiosk.isClosed()) await kiosk.close();
    return s;
  };
  await invoke('events:setStatus', { id: event.id, status: 'active' });
  const first = await runSession(event.id, '91-workflow-preview');
  const job = await waitPrints(1);
  assert.deepEqual([job.copies, job.rotate], [2, true]);
  assert.deepEqual(pngSize(job.imagePath), [1800, 1200]);
  copyFileSync(job.imagePath, join(shots, '92-workflow-print.png'));
  step('capture, preview and print');

  // Another event, to prove the two are never mixed
  const other = await invoke('events:duplicate', { id: event.id });
  await invoke('events:setStatus', { id: other.id, status: 'active' });
  const second = await runSession(other.id);
  await waitPrints(2);

  // Dashboard of the first event
  await navTo('Events');
  await page.getByRole('link', { name: 'Dashboard of DEMO Santos Reyes Wedding', exact: true }).click();
  await page.getByRole('heading', { name: 'DEMO Santos Reyes Wedding', exact: true }).waitFor();
  const stat = (label) => page.locator('.stat', { hasText: label }).locator('.stat__value').innerText();
  assert.deepEqual([await stat('Sessions'), await stat('Waiting prints'), await stat('Failed prints')], ['1', '0', '0']);
  assert.equal(await page.locator('.stat').nth(1).locator('.stat__value').innerText(), '2');
  assert.match(await page.locator('.layouts-used tbody').innerText(), /Hero \+ Two\s+1\s+2/);
  await page.getByRole('button', { name: first.shortCode }).waitFor();
  assert.equal(await page.getByText(second.shortCode).count(), 0, 'no session of the other event');
  await page.waitForTimeout(400);
  await shot('93-event-dashboard');

  await page.getByRole('button', { name: 'Prints', exact: true }).click();
  await page.getByRole('button', { name: `Reprint ${first.shortCode}` }).click();
  await page.getByRole('dialog').getByLabel('Copies').fill('3');
  await page.getByRole('dialog').getByRole('button', { name: 'Print', exact: true }).click();
  await toast('Reprint sent to the queue');
  assert.equal((await waitPrints(3)).copies, 3);
  await page.waitForFunction(() => document.querySelectorAll('.stat__value')[1]?.textContent === '5');
  assert.equal(await page.getByText(second.shortCode).count(), 0, 'no print of the other event');
  await page.waitForTimeout(400);
  await shot('94-event-prints');

  await page.getByRole('button', { name: 'Gallery', exact: true }).click();
  await page.locator('.gallery__item').first().waitFor();
  assert.equal(await page.locator('.gallery__item').count(), 1, 'only this event');
  await page.waitForTimeout(400);
  await shot('95-event-gallery');
  assert.equal((await invoke('events:dashboard', { id: other.id })).prints.copies, 2, 'the reprint belongs to one event');
  step('dashboard: totals, layouts, history, reprint and gallery of one event only');

  await app.close();
  console.log('E2E event workflow test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  for (const w of app.windows()) await w.screenshot({ path: join(shots, 'failure-workflow.png') }).catch(() => {});
  await app.close().catch(() => {});
  process.exit(1);
}
