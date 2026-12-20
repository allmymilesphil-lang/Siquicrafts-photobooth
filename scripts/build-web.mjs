// Bundles the customer app (src/web/booth) for the SiquiCrafts website.
// Output: cloud/website/booth.html + cloud/website/assets/booth/*, copied into the website repo (siquicraft).
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

const out = 'cloud/website/assets/booth';
rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: { app: 'src/web/booth/main.tsx' },
  outdir: out,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  jsx: 'automatic',
  alias: { '@shared': './src/shared' },
  loader: { '.woff2': 'file', '.woff': 'file', '.png': 'dataurl', '.svg': 'dataurl' },
  assetNames: 'files/[name]-[hash]',
  // Latin fonts only: other scripts fall back to system fonts, which keeps the website small.
  plugins: [
    {
      name: 'latin-fonts-only',
      setup(b) {
        b.onResolve({ filter: /\.woff2?$/ }, (a) => (/-latin-(?:wght|\d+)-normal\.woff2?$/.test(a.path) ? undefined : { path: a.path, external: true }));
      }
    }
  ],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info'
});
