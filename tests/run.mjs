import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { soundChecks } from './checks.mjs';

await mkdir('dist', { recursive: true });
await build({ entryPoints: ['tests/unit.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/unit.mjs' });
execFileSync('node', ['dist/unit.mjs'], { stdio: 'inherit' });
await build({ entryPoints: ['tests/plan.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/plan.mjs' });
execFileSync('node', ['dist/plan.mjs'], { stdio: 'inherit' });

// The sound checks need a real browser. They are skipped if Playwright is not installed.
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('Playwright not found, sound checks skipped.'); process.exit(0); }
await build({ entryPoints: ['tests/harness.ts'], bundle: true, format: 'iife', outfile: 'dist/harness.js' });
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
// Served as localhost, because recording the live sound needs a secure page.
await page.route('http://localhost/', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
await page.goto('http://localhost/');
await page.addScriptTag({ content: await readFile('dist/harness.js', 'utf8') });
const r = await page.evaluate(() => window.measure());
r.live = await page.evaluate(() => window.live());
r.moved = await page.evaluate(() => window.moved());
await browser.close();
console.log(JSON.stringify(r, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1));

let bad = 0;
for (const [name, ok] of soundChecks(r)) { console.log(ok ? '  ok' : '  FAIL', name); if (!ok) bad++; }
process.exit(bad ? 1 : 0);
