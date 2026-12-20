// Development launcher: starts the Vite dev server for the renderer, builds main/preload, then starts Electron.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import electronPath from 'electron';

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = `http://localhost:${server.config.server.port}/`;
execFileSync(process.execPath, ['scripts/build-main.mjs'], { stdio: 'inherit' });

const child = spawn(String(electronPath), ['.'], {
  stdio: 'inherit',
  env: { ...process.env, SQC_RENDERER_URL: url, SQC_DEV: '1' }
});
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
