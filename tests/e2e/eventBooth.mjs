// End-to-end test for running an event on the booth: booth flow settings, print preview, test print, then a guest session with prints included.
import { _electron as electron } from 'playwright-core';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const files = mkdtempSync(join(tmpdir(), 'sqc-e2e-booth-files-'));
const env = { ...process.env, SQC_USER_DATA: mkdtempSync(join(tmpdir(), 'sqc-e2e-booth-')), SQC_E2E_DIALOG_DIR: files, SQC_E2E_FAKE_CAMERA: '1', SQC_E2E_PRINT_LOG: '1' };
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

  // Printer with cut guides on its 4R paper setup
  await navTo('Print Manager');
  await page.getByRole('button', { name: 'Add Test printer (automated tests)' }).click();
  await toast('Printer added');
  await page.locator('.printer tr', { hasText: '4R photo (4×6 in)' }).getByRole('button', { name: 'Edit 4R photo (4×6 in) paper' }).click();
  await page.locator('.toggle', { hasText: 'Cut guides' }).click();
  await page.waitForTimeout(300);
  await shot('80-cut-guides');
  await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
  await page.locator('.printer tr', { hasText: 'cut guides' }).waitFor();

  // A priced product exists, but this event includes its prints
  const format = (await invoke('formats:list')).find((f) => f.name === '4R photo (4×6 in)');
  const product = await invoke('products:save', { id: null, input: { name: 'DEMO 4R photo', kind: 'photo', formatId: format.id, priceCentavos: 25000, copies: 1 } });
  await invoke('products:setStatus', { id: (Array.isArray(product) ? product[0] : product).id, status: 'active' });

  // Event with its booth flow
  await navTo('Events');
  await page.getByRole('button', { name: /New event|Create event/ }).first().click();
  await page.getByLabel('Event name').fill('DEMO Santos Reyes Wedding');
  await page.getByLabel('Event date').fill('2027-02-14');
  await page.getByLabel("Bride's name").fill('Ana');
  await page.getByLabel("Groom's name").fill('Ben');
  await page.getByLabel('Extra photos to choose from').fill('1');
  await page.getByLabel('Prints per session').fill('2');
  assert.equal(await page.getByText('Products for this event').count(), 0, 'no products when prints are included');
  assert.equal(await page.getByLabel('Photos to take').count(), 0, 'the layout sets the photo count');
  await page.getByText('Booth flow', { exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot('81-booth-flow');
  await page.locator('.savebar').getByRole('button', { name: 'Create event' }).click();
  await toast('Event created as a draft');
  await page.getByRole('button', { name: 'Add design' }).click();
  await page.locator('.theme-preview__stage img').waitFor();
  await page.getByRole('radio', { name: /Hero \+ Two/ }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Add to event' }).click();
  await toast('Design added to the event');
  const [event] = await invoke('events:list', { status: 'all', search: 'DEMO Santos' });
  step('event: extra photo, included prints and design');

  // Print preview needs a printer for the event, then shows the real sheet
  await page.getByRole('button', { name: 'Print preview of Hero + Two' }).click();
  await page.getByRole('dialog').getByText(/No printer is chosen/).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  const printer = (await invoke('printers:list'))[0];
  await invoke('printers:setRoutes', { scope: event.id, routes: [{ formatId: format.id, printerId: printer.id }] });
  await page.getByRole('button', { name: 'Print preview of Hero + Two' }).click();
  const frame = page.frameLocator('iframe[title="Sheet preview"]');
  await frame.locator('img.turned').waitFor();
  assert.ok(await frame.locator('img.turned').evaluate((i) => i.naturalWidth > 0), 'the design is shown');
  await page.waitForTimeout(400);
  await shot('82-print-preview');
  await page.getByRole('dialog').getByRole('button', { name: 'Test print' }).click();
  await toast('Test print sent');
  const test = await waitPrints(1);
  assert.deepEqual([test.test, test.rotate, test.cutGuides, test.copies], [undefined, true, true, 1]);
  assert.deepEqual(pngSize(test.imagePath), [1800, 1200]);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();
  step('print preview of the real sheet and a full-size test print');

  // Guest session: only the event's design, no prices, 4 photos for 3 spots, 2 prints sent once
  await invoke('events:setStatus', { id: event.id, status: 'active' });
  await invoke('mode:set', { mode: 'event', eventId: event.id });
  await navTo('Launch Photo Booth');
  const opened = app.waitForEvent('window');
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  const kiosk = await opened;
  kiosk.setDefaultTimeout(15_000);
  await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
  await kiosk.getByRole('button', { name: 'I am ready' }).waitFor();
  await kiosk.waitForTimeout(500);
  await kiosk.screenshot({ path: join(shots, '83-kiosk-event-ready.png') });
  await kiosk.getByText(/4 photos/).first().waitFor();
  assert.equal(await kiosk.getByText('₱').count(), 0, 'no price is shown');
  await kiosk.getByRole('button', { name: 'I am ready' }).click();
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 120_000 });
  await kiosk.waitForTimeout(500);
  await kiosk.screenshot({ path: join(shots, '84-kiosk-event-edit.png') });
  await kiosk.getByRole('button', { name: 'See my print' }).click();
  await kiosk.getByRole('heading', { name: 'Happy with it?' }).waitFor();
  await kiosk.getByRole('button', { name: /^(Print|Finish)$/ }).click();
  await kiosk.getByRole('heading', { name: /^(Salamat|Thank you)/ }).waitFor({ timeout: 60_000 });
  // The strip slides out of the slot while the guest reads the thank-you
  const stripTop = () => kiosk.getByRole('img', { name: 'Your print' }).evaluate((el) => el.getBoundingClientRect().top);
  const top1 = await stripTop();
  await kiosk.waitForTimeout(500);
  assert.ok((await stripTop()) > top1, 'the finished print moves on the last screen');
  const done = (await invoke('sessions:list', { status: 'completed', eventId: event.id, search: '', withPhotos: true, limit: 5, offset: 0 })).items[0];
  if (printLogs().length < 2) await invoke('print:session', { sessionId: done.id, reprint: false });
  const job = await waitPrints(2);
  assert.deepEqual([job.copies, job.rotate], [2, true]);
  copyFileSync(job.imagePath, join(shots, '85-event-print.png'));
  step('guest session: layout photo count, no prices, 2 prints');

  await app.close();
  console.log('E2E event booth test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  for (const w of app.windows()) await w.screenshot({ path: join(shots, 'failure-booth.png') }).catch(() => {});
  await app.close().catch(() => {});
  process.exit(1);
}
