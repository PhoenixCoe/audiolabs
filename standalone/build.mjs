/** Packs the whole app into one HTML file (dist/room.html) with fonts inside. No camera in this version. */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({
  absWorkingDir: root,
  entryPoints: ['standalone/entry.tsx'],
  bundle: true,
  minify: true,
  write: false,
  outdir: 'dist',
  jsx: 'automatic',
  loader: { '.woff2': 'dataurl' },
  define: { 'process.env.NEXT_PUBLIC_HEAD_TRACKING': '"0"', 'process.env.NODE_ENV': '"production"' },
  logOverride: { 'ignored-bare-import': 'silent' },
});
const text = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
const js = text('.js').replace(/<\/script/gi, '<\\/script');
const css = text('.css').replace(/<\/style/gi, '<\\/style');
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Room</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/room.html', import.meta.url), html);
console.log(`dist/room.html ${(html.length / 1024).toFixed(0)} KB`);
