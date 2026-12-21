import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

await mkdir('dist', { recursive: true });
await build({ entryPoints: ['tests/unit.ts'], bundle: true, platform: 'node', format: 'esm', outfile: 'dist/unit.mjs' });
execFileSync('node', ['dist/unit.mjs'], { stdio: 'inherit' });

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
await browser.close();
console.log(JSON.stringify(r, (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v), 1));

const checks = [
  ['a part on your left is louder in the left ear', r.left.l - r.left.r > 4],
  ['a part on your right is louder in the right ear', r.right.r - r.right.l > 4],
  ['straight ahead reaches both ears evenly', Math.abs(r.ahead.l - r.ahead.r) < 1.5],
  ['behind sounds different from ahead', Math.abs(r.ahead.bl - r.behind.bl) / r.ahead.bl > 0.05],
  ['turn right and what was ahead moves to your left ear', r.aheadTurnedRight.l - r.aheadTurnedRight.r > 4],
  ['far is quieter than near', r.near.l - r.far.l > 2.5],
  ['cut silence does not move the timing (within 1 ms)', Math.abs(r.clickCut - r.clickWhole) < 0.001],
  ['skipping lands on the right moment (within 1 ms)', Math.abs(r.clickSeek - r.clickCut) < 0.001],
  ['moving a part while it plays does not click', r.moveClick < 3],
  ['turning your head while it plays does not click', r.turnClick < 3],
  ['dragging and turning on a live clock does not tick', r.live.worst < 3 && r.live.seconds > 3],
  ['16 loud parts do not clip', r.peak <= 1],
  // Below 1 would stutter. Three times over leaves room for a slow computer doing other things.
  [`a 16 part song has at least 3 times the speed it needs (${(20 / r.busySeconds).toFixed(1)} times)`, 20 / r.busySeconds > 3],
  [`a 6 part song has at least 5 times the speed it needs (${(20 / r.usualSeconds).toFixed(1)} times)`, 20 / r.usualSeconds > 5],
];
let bad = 0;
for (const [name, ok] of checks) { console.log(ok ? '  ok' : '  FAIL', name); if (!ok) bad++; }
process.exit(bad ? 1 : 0);
