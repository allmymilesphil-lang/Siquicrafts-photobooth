// Bundles the Electron main process and the preload script with esbuild.
import { build } from 'esbuild';
import { execSync } from 'node:child_process';

let commit = 'unknown';
try {
  commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
} catch {}
const stamp = `${commit} · built ${new Date().toISOString().slice(0, 10)}`;

const watch = process.argv.includes('--watch');
const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  external: ['electron'],
  define: { __SQC_BUILD__: JSON.stringify(stamp) },
  alias: { '@shared': './src/shared' },
  logLevel: 'info'
};

await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs' });
await build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload/preload.cjs' });
if (watch) console.log('Use `npm run dev` for watch mode.');
