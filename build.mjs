import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['client.mjs'],
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  outfile: 'public/app.js',
});
