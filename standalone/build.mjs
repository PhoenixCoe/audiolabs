/** Packs the whole app into one HTML file with fonts inside: dist/room.html to open, index.html for GitHub Pages. No camera in this version. */
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
  define: { 'process.env.NEXT_PUBLIC_HEAD_TRACKING': '"0"', 'process.env.NEXT_PUBLIC_BASE_PATH': '""', 'process.env.NODE_ENV': '"production"' },
  logOverride: { 'ignored-bare-import': 'silent' },
});
const text = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
const js = text('.js').replace(/<\/script/gi, '<\\/script');
const css = text('.css').replace(/<\/style/gi, '<\\/style');
const icon = encodeURIComponent(await readFile(new URL('../src/app/icon.svg', import.meta.url), 'utf8'));
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Room</title>
<link rel="icon" href="data:image/svg+xml,${icon}">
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
// The copy at the top of the repo is the website when Pages is set to "Deploy from a branch".
await writeFile(new URL('../index.html', import.meta.url), html);
// GitHub Pages must serve the files as they are, without running them through Jekyll.
await writeFile(new URL('../.nojekyll', import.meta.url), '');
console.log(`dist/room.html and index.html ${(html.length / 1024).toFixed(0)} KB`);
