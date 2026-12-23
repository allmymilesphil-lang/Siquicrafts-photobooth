// End-to-end test for "never lose a session": the app is killed mid-session, the camera drops out, the guest walks away,
// then the ready check, and a backup restored after the data was changed.
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const shots = join(process.cwd(), 'tests/e2e/screenshots');
mkdirSync(shots, { recursive: true });
const drive = mkdtempSync(join(tmpdir(), 'sqc-e2e-usb-'));
const env = {
  ...process.env,
  SQC_USER_DATA: mkdtempSync(join(tmpdir(), 'sqc-e2e-lose-')),
  SQC_E2E_DIALOG_DIR: mkdtempSync(join(tmpdir(), 'sqc-e2e-lose-files-')),
  SQC_E2E_PICK_FOLDER: drive,
  SQC_E2E_FAKE_CAMERA: '1',
  SQC_E2E_PRINT_LOG: '1'
};
delete env.NODE_OPTIONS;
delete env.SQC_DEV;
const step = (s) => console.log(`✓ ${s}`);
let app;

const launch = async () => {
  app = await electron.launch({ args: ['--no-sandbox', '.'], env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  return page;
};
const windowAt = async (hash) => {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((x) => x.url().includes(hash));
    if (w) {
      w.setDefaultTimeout(20_000);
      return w;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`No window at ${hash}`);
};
// This computer has no voices, so these stand in: they note what the booth would say.
const fakeVoices = () => {
  const voice = (name, lang) => ({ name, lang, localService: true, default: false, voiceURI: name });
  window.__said = [];
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };
  const synth = Object.assign(new EventTarget(), {
    speaking: false,
    pending: false,
    getVoices: () => [voice('Zarvox', 'en-US'), voice('Samantha', 'en-US'), voice('Daniel', 'en-GB')],
    speak: (u) => window.__said.push(u.text),
    cancel: () => {}
  });
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
};
const invokeOn = (page) => (channel, input) =>
  page.evaluate(async ([c, i]) => {
    const r = await window.siquicrafts.invoke(c, i);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.data;
  }, [channel, input]);
const signIn = async (page) => {
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await page.getByRole('button', { name: /Sign in/ }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
};

try {
  let page = await launch();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('Your name').fill('Demo Owner');
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('demo-password-123');
  await page.getByLabel('Confirm password').fill('demo-password-123');
  await page.getByLabel('Kiosk exit PIN').fill('2468');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();
  let invoke = invokeOn(page);

  // An event whose design comes from a layout; short countdown, 15 s until "Are you still there?"
  const all = await invoke('settings:getAll');
  await invoke('settings:update', { section: 'kiosk', value: { ...all.kiosk, inactivityTimeoutSeconds: 15 } });
  await page.getByRole('navigation').getByRole('link', { name: 'Events', exact: true }).click();
  await page.getByRole('button', { name: /New event|Create event/ }).first().click();
  await page.getByLabel('Event name').fill('DEMO Practice Event');
  await page.getByLabel('Event date').fill('2027-02-14');
  await page.locator('.savebar').getByRole('button', { name: 'Create event' }).click();
  await page.locator('.toast', { hasText: 'Event created as a draft' }).waitFor();
  await page.getByRole('button', { name: 'Add design' }).click();
  await page.locator('.theme-preview__stage img').waitFor();
  await page.getByRole('radio', { name: /Hero \+ Two/ }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Add to event' }).click();
  await page.locator('.toast', { hasText: 'Design added to the event' }).waitFor();
  const [event] = await invoke('events:list', { status: 'all', search: 'DEMO Practice' });
  const { id, status, createdAt, updatedAt, archivedAt, ...input } = await invoke('events:get', { id: event.id });
  await invoke('events:update', { id, input: { ...input, sessionConfig: { ...input.sessionConfig, countdownSeconds: 2, captureIntervalSeconds: 1 }, booth: { ...input.booth, extraShots: 1 } } });
  await invoke('events:setStatus', { id: event.id, status: 'active' });
  await invoke('mode:set', { mode: 'event', eventId: event.id });

  // Ready check on the Launch page
  await invoke('printers:add', { systemName: 'E2E_TEST_PRINTER' });
  await page.getByRole('navigation').getByRole('link', { name: 'Launch Photo Booth' }).click();
  await page.getByRole('button', { name: 'Check now' }).click();
  await page.getByAltText('Test photo').waitFor();
  await page.getByText(/No printer is chosen for/).waitFor();
  const paper = page.locator('.ready__row', { hasText: 'Paper in' });
  await paper.locator('input').fill('18');
  await paper.getByRole('button', { name: 'Save' }).click();
  await paper.getByText(/About 18 sheets left/).waitFor();
  await page.locator('.toast').first().waitFor({ state: 'detached' });
  await page.screenshot({ path: join(shots, '90-ready-check.png'), fullPage: true });
  await page.locator('.card', { hasText: 'Ready check' }).last().screenshot({ path: join(shots, '90b-ready-card.png') });
  step('ready check: test photo, printer problem named, paper entered by staff');

  // Session, then the whole app is killed as in a power cut
  await page.getByRole('button', { name: 'Launch Photo Booth' }).click();
  let kiosk = await windowAt('/kiosk');
  await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
  await kiosk.getByRole('button', { name: 'I am ready' }).click();
  await kiosk.getByText('Photo 3 of 4').waitFor();
  app.process().kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 1500));
  await launch();
  kiosk = await windowAt('/kiosk');
  await kiosk.getByRole('heading', { name: 'Were you in the middle of a session?' }).waitFor();
  await kiosk.getByText('The first 2 photos are safe.').waitFor();
  await kiosk.waitForTimeout(400);
  await kiosk.screenshot({ path: join(shots, '91-continue.png') });
  await kiosk.getByRole('button', { name: 'Yes, continue' }).click();
  await kiosk.getByText(/Your first 2 photos are safe · 2 to go/).waitFor();
  await kiosk.waitForTimeout(400);
  await kiosk.screenshot({ path: join(shots, '92-resumed.png') });
  step('power cut: the booth screen opens by itself and the session continues at photo 3');

  // Camera unplugged during the countdown, back a few seconds later
  await kiosk.getByRole('button', { name: 'Continue', exact: true }).click();
  await kiosk.getByText('Photo 3 of 4').waitFor();
  await kiosk.evaluate(() => {
    const md = navigator.mediaDevices;
    window.__open = md.getUserMedia.bind(md);
    md.getUserMedia = () => Promise.reject(new DOMException('unplugged', 'NotFoundError'));
    document.querySelector('video').srcObject.getTracks().forEach((t) => t.stop());
  });
  await kiosk.getByRole('heading', { name: 'The camera is taking a moment' }).waitFor();
  await kiosk.waitForTimeout(3000);
  assert.equal(await kiosk.locator('.ks__thumb.is-done').count(), 2, 'no photo is taken without a camera');
  await kiosk.screenshot({ path: join(shots, '93-camera-lost.png') });
  await kiosk.evaluate(() => {
    navigator.mediaDevices.getUserMedia = window.__open;
  });
  await kiosk.getByRole('heading', { name: 'The camera is taking a moment' }).waitFor({ state: 'detached' });
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 60_000 });
  step('camera unplugged: countdown waits, reconnects and carries on');

  // The screen itself crashes while the guest is choosing
  await kiosk.getByRole('tab', { name: 'Look' }).click();
  await kiosk.getByRole('button', { name: 'Black and white' }).click();
  await kiosk.waitForTimeout(900);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/kiosk')).webContents.forcefullyCrashRenderer());
  await new Promise((r) => setTimeout(r, 3000));
  const recovered = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/kiosk')).webContents;
    const js = (code) => wc.executeJavaScript(code);
    const until = async (code) => {
      for (let i = 0; i < 100; i++) {
        if (await js(code)) return true;
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;
    };
    const press = (t) => `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(t)}); b?.click(); return !!b; })()`;
    return {
      offered: await until(`document.body.innerText.includes('All the photos are safe.')`),
      continued: await until(press('Yes, continue')),
      review: await until(`document.body.innerText.includes('Make it yours')`),
      look: (await until(press('Look'))) && (await until(`document.querySelector('[aria-label="Look"] [aria-pressed="true"]')?.textContent === 'Black and white'`)),
      done: (await until(press('See my print'))) && ((await js(press('Print'))) || (await until(press('Finish')))) && (await until(`document.body.innerText.includes('Thank you')`))
    };
  });
  assert.deepEqual(recovered, { offered: true, continued: true, review: true, look: true, done: true });
  await app.close();
  step('screen crash while editing: photos and look are back, and the print is finished');

  // Guest walks away
  page = await launch();
  await signIn(page);
  invoke = invokeOn(page);
  const done = await invoke('sessions:list', { status: 'completed' });
  assert.equal(done.total, 1);
  assert.equal((await invoke('sessions:get', { id: done.items[0].id })).customization.filter, 'bw');
  await invoke('booth:launch');
  kiosk = await windowAt('/kiosk');
  await kiosk.getByRole('button', { name: 'Sound on' }).waitFor();
  await kiosk.evaluate(fakeVoices);
  await kiosk.getByRole('button', { name: 'Start', exact: true }).click();
  await kiosk.getByRole('button', { name: 'I am ready' }).click();
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor({ timeout: 60_000 });
  const said = await kiosk.evaluate(() => window.__said);
  const photo = ['2', '1', 'Smile!'];
  const next = ['1', 'Smile!'];
  assert.deepEqual(said.slice(0, 12), [...photo, 'Nice! Next pose.', ...next, 'Nice! Next pose.', ...next, 'Lovely! Last one.', ...next]);
  assert.equal(said[12], 'All done! Beautiful!');
  step('the voice counts down and talks between the photos');
  const ask = kiosk.getByRole('alertdialog', { name: 'Are you still there?' });
  await ask.waitFor({ timeout: 25_000 });
  await kiosk.waitForTimeout(300);
  await kiosk.screenshot({ path: join(shots, '94-still-there.png') });
  await kiosk.getByRole('button', { name: "Yes, I'm here" }).click();
  await ask.waitFor({ state: 'detached' });
  await kiosk.getByRole('heading', { name: 'Make it yours' }).waitFor();
  await ask.waitFor({ timeout: 25_000 });
  await kiosk.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 30_000 });
  await kiosk.waitForTimeout(800);
  assert.equal(await kiosk.getByText('Were you in the middle').count(), 0, 'a guest who left is not offered to the next one');
  assert.equal((await invoke('sessions:list', { status: 'abandoned' })).total, 1);
  step('guest walks away: asked first, then the booth starts over and deletes the photos');

  // Backup, a change, then restore
  await kiosk.keyboard.press('Control+Shift+E');
  for (const k of '2468') await kiosk.keyboard.press(k);
  await kiosk.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(800);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await page.evaluate(fakeVoices);
  await page.getByRole('tab', { name: 'Kiosk' }).click();
  const voiceCard = page.locator('.card', { hasText: 'Booth voice' }).last();
  await voiceCard.getByLabel('Voice', { exact: true }).selectOption('Daniel');
  await voiceCard.getByRole('button', { name: 'Listen' }).click();
  assert.deepEqual(await page.evaluate(() => window.__said), ['Ready? 3, 2, 1, smile!']);
  await voiceCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '97-voice.png') });
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await page.locator('.toast').first().waitFor();
  assert.equal((await invoke('settings:getAll')).kiosk.voiceName, 'Daniel');
  await page.getByRole('tab', { name: 'Storage and sync' }).click();
  await page.getByRole('button', { name: 'Choose drive or folder' }).click();
  await page.getByRole('button', { name: 'Back up now' }).click();
  await page.locator('.toast', { hasText: 'Backup finished' }).waitFor();
  await page.waitForTimeout(400);
  await page.locator('.card', { hasText: 'Keeps a copy of your events' }).last().screenshot({ path: join(shots, '95-backup.png') });
  await invoke('events:setStatus', { id: event.id, status: 'archived' }).catch(() => {});
  const full = await invoke('settings:getAll');
  await invoke('settings:update', { section: 'booth', value: { ...full.booth, boothName: 'Changed after the backup' } });
  await page.getByRole('button', { name: 'Restore from a backup' }).click();
  await page.getByRole('dialog').getByText(/1 finished sessions?/).waitFor();
  await page.screenshot({ path: join(shots, '96-restore.png') });
  const closed = app.waitForEvent('close');
  await page.getByRole('button', { name: 'Restore and restart' }).click().catch(() => {});
  await closed;
  page = await launch();
  await signIn(page);
  invoke = invokeOn(page);
  assert.notEqual((await invoke('settings:getAll')).booth.boothName, 'Changed after the backup');
  const kept = await invoke('sessions:list', { status: 'completed', withPhotos: true });
  assert.equal(kept.total, 1, 'photos still on this Mac are kept');
  step('backup to a drive and restore');

  await app.close();
  console.log('E2E never-lose test passed.');
} catch (e) {
  console.error('E2E FAILED:', e);
  for (const [i, w] of (app?.windows() ?? []).entries()) await w.screenshot({ path: join(shots, `failure-lose-${i}.png`), timeout: 3000 }).catch(() => {});
  await app?.close().catch(() => {});
  process.exit(1);
}
