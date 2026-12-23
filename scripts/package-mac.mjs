// Builds the installed Mac app "SiquiCrafts Photo Booth.app" and puts it in Applications.
// Run on the booth Mac: `npm run app:mac` (or double-click "Install or Update Booth.command").
// Free: uses Electron's own packager. The app is not signed with an Apple Developer ID (that costs a yearly fee),
// so it is signed "ad hoc" on this Mac instead. It is built on the same Mac, so macOS opens it without warnings.
// Options: --no-install (only build into out/), --arch=arm64|x64, --platform=darwin (for testing on other systems).
import { packager } from '@electron/packager';
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_NAME = 'SiquiCrafts Photo Booth';
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const install = !process.argv.includes('--no-install');
const platform = arg('platform', process.platform);
const arch = arg('arch', process.arch === 'arm64' ? 'arm64' : 'x64');
const onMac = process.platform === 'darwin';
if (platform !== 'darwin') {
  console.error('This script builds the Mac app only.');
  process.exit(1);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });
const step = (t) => console.log(`\n▸ ${t}`);

step('Building the booth');
run('npm run build');

// App icon from the official logo. Needs the Mac's own sips and iconutil; elsewhere the default icon is used.
let icon;
if (onMac) {
  step('Making the app icon');
  const set = join(root, 'out', 'icon.iconset');
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set, { recursive: true });
  const src = join(root, 'assets', 'brand', 'siquicrafts-logo-transparent-512.png');
  try {
    for (const s of [16, 32, 128, 256, 512]) {
      execFileSync('sips', ['-z', String(s), String(s), src, '--out', join(set, `icon_${s}x${s}.png`)], { stdio: 'ignore' });
      execFileSync('sips', ['-z', String(s * 2), String(s * 2), src, '--out', join(set, `icon_${s}x${s}@2x.png`)], { stdio: 'ignore' });
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', join(root, 'out', 'icon.icns')]);
    icon = join(root, 'out', 'icon.icns');
  } catch {
    console.log('  Could not make the icon; using the default one.');
  }
}

// The small program that reads the touchscreen, so guests can tap while staff use the mouse. Needs Apple's free command
// line tools (they come with git on a Mac). Without it the booth works as before and Devices says it is not installed.
const extraResource = [];
if (onMac) {
  step('Building the touchscreen reader');
  const reader = join(root, 'out', 'touch-reader');
  mkdirSync(join(root, 'out'), { recursive: true });
  try {
    execFileSync('xcrun', ['clang', '-O2', '-Wall', '-mmacosx-version-min=12.0', join(root, 'native', 'touch-reader.c'), '-framework', 'IOKit', '-framework', 'CoreFoundation', '-o', reader], { stdio: 'inherit' });
    extraResource.push(reader);
  } catch {
    console.log('  Could not build it. Everything else works; run "xcode-select --install" and try again to add it.');
  }
}

step(`Packaging the app (${arch})`);
const electronVersion = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
const keep = (p) => p === '' || p === '/package.json' || p === '/dist' || p.startsWith('/dist/');
const [out] = await packager({
  dir: root,
  out: join(root, 'out'),
  overwrite: true,
  platform,
  arch,
  electronVersion,
  name: APP_NAME,
  executableName: APP_NAME,
  appBundleId: 'com.siquicrafts.photobooth',
  appCategoryType: 'public.app-category.photography',
  icon,
  asar: true,
  extraResource,
  prune: false, // everything the app needs is bundled into dist/
  ignore: (p) => !keep(p),
  extendInfo: {
    NSCameraUsageDescription: 'The photo booth uses the camera to take guests’ photos.',
    LSMinimumSystemVersion: '12.0'
  }
});
const built = join(out, `${APP_NAME}.app`);
if (!existsSync(built)) throw new Error(`Packaging did not produce ${built}`);

if (onMac) {
  step('Signing the app for this Mac');
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', built], { stdio: 'inherit' });
}

if (!install || !onMac) {
  console.log(`\n✓ Built ${built}`);
  process.exit(0);
}

step('Closing the booth app if it is open');
try {
  execFileSync('osascript', ['-e', `tell application "${APP_NAME}" to quit`], { stdio: 'ignore', timeout: 15000 });
} catch {}
try {
  execFileSync('pkill', ['-x', APP_NAME], { stdio: 'ignore' });
} catch {}

step('Installing into Applications');
let dest = join('/Applications', `${APP_NAME}.app`);
try {
  rmSync(dest, { recursive: true, force: true });
  cpSync(built, dest, { recursive: true, verbatimSymlinks: true });
} catch {
  // No permission for /Applications: use the personal Applications folder instead.
  const mine = join(homedir(), 'Applications');
  mkdirSync(mine, { recursive: true });
  dest = join(mine, `${APP_NAME}.app`);
  rmSync(dest, { recursive: true, force: true });
  cpSync(built, dest, { recursive: true, verbatimSymlinks: true });
}
console.log(`\n✓ Installed ${dest}\n  Your events, designs, sessions and settings are kept (they live in the booth's data folder, not in the app).`);
