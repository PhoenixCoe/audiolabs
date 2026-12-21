// Drives the real screens in a browser and takes pictures. Run after `npm run build`.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const server = createServer(async (req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  try { const body = await readFile(join('out', path)); res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(4173, r));
await mkdir('shots', { recursive: true });

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const sizes = { desk: { width: 1280, height: 800 } };
const want = process.argv[2] ?? 'desk';
const all = { desk: [1280, 800], laptop: [1366, 768], big: [1920, 1080], phone: [390, 844] };
const [width, height] = all[want];
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: want === 'phone', isMobile: want === 'phone' });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
await page.goto('http://localhost:4173/');
await page.waitForTimeout(1200);
const shot = async (name) => page.screenshot({ path: `shots/${want}-${name}.png` });
const sizeCheck = () => page.evaluate(() => ({ overX: document.documentElement.scrollWidth - innerWidth, overY: document.documentElement.scrollHeight - innerHeight }));
await shot('1-empty');
console.log('empty', JSON.stringify(await sizeCheck()));
await page.getByRole('button', { name: 'Try a test tune' }).click();
await page.getByRole('button', { name: 'Play' }).waitFor({ timeout: 60000 });
await page.waitForTimeout(600);
await shot('2-loaded');
console.log('loaded', JSON.stringify(await sizeCheck()));
console.log('rows', JSON.stringify(await page.locator('.part').allInnerTexts()));
await page.getByRole('button', { name: 'Play' }).click();
// Skip to where most parts are playing.
const seek = page.getByRole('slider', { name: 'Place in the song' });
await seek.fill('22');
await seek.dispatchEvent('keyup');
await page.waitForTimeout(1500);
await shot('3-playing');
console.log('clock', await page.locator('.clock').innerText());
const rows = () => page.locator('.part').allInnerTexts().then((r) => r.map((t) => t.replace('\n', ': ')));
if (process.argv[3] === 'flows') {
  const step = (name, ok) => console.log(ok ? '  ok' : '  FAIL', name);
  // Drag the vocals by their name.
  const tag = page.locator('.tag', { hasText: 'Vocals' });
  const before = (await rows())[0];
  const b = await tag.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x - 220, b.y + 90, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const after = (await rows())[0];
  step(`dragging moves a part (${before} -> ${after})`, before !== after && /left/i.test(after));
  await shot('4-dragged');
  // Arrow keys move the picked part.
  await page.locator('.part', { hasText: 'Bass' }).click();
  const bass = (await rows())[1];
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
  step(`arrow keys move the picked part (${bass} -> ${(await rows())[1]})`, bass !== (await rows())[1]);
  // Space pauses and plays.
  await page.locator('.bar h1').click();
  await page.keyboard.press(' ');
  step('space pauses', (await page.locator('.play').innerText()) === 'PLAY');
  const t = await page.locator('.clock').innerText();
  await page.waitForTimeout(500);
  step('time holds while paused', t === (await page.locator('.clock').innerText()));
  await page.keyboard.press(' ');
  await page.waitForTimeout(1600);
  step('space plays again and time moves', t !== (await page.locator('.clock').innerText()));
  // Turn the head to the right: what was ahead is now to the left.
  await page.getByRole('slider', { name: 'Head turn' }).fill('90');
  await page.waitForTimeout(400);
  const drums = (await rows()).find((r) => r.startsWith('DRUMS'));
  step(`turning right puts what was behind on your right (${drums})`, /: Right/.test(drums));
  step('turn is shown in words', (await page.locator('.turn output').innerText()) === '90° right');
  await shot('5-turned');
  await page.getByRole('slider', { name: 'Head turn' }).fill('0');
  // The other seat, then back: moved parts keep their places.
  const mine = await rows();
  await page.getByRole('radio', { name: 'Front row' }).click();
  await page.waitForTimeout(500);
  const front = await rows();
  step('front row has its own places', front[2] !== mine[2] && /Ahead/.test(front[2]));
  await shot('6-front-row');
  await page.getByRole('radio', { name: 'Inside the band' }).click();
  await page.waitForTimeout(300);
  step('going back keeps what you moved', JSON.stringify(await rows()) === JSON.stringify(mine));
  // The end of the song.
  await seek.fill('38.5');
  await seek.dispatchEvent('keyup');
  await page.waitForTimeout(1800);
  step('the song stops at the end and goes back to the start', (await page.locator('.play').innerText()) === 'PLAY' && (await page.locator('.clock').innerText()).startsWith('0:00'));
  // Space still works when a slider has the focus.
  await page.locator('.play').click();
  await seek.focus();
  await page.keyboard.press(' ');
  await page.waitForTimeout(150);
  step('space pauses with the song slider focused', (await page.locator('.play').innerText()) === 'PLAY');
  await page.getByRole('slider', { name: 'Head turn' }).focus();
  await page.keyboard.press(' ');
  await page.waitForTimeout(150);
  step('space plays with the head slider focused', (await page.locator('.play').innerText()) === 'PAUSE');
  // Skipping to the very end while playing finishes the song.
  await seek.focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(400);
  step('skipping to the end stops there', (await page.locator('.play').innerText()) === 'PLAY' && (await page.locator('.clock').innerText()).startsWith('0:00'));
  // Opening another song while one plays.
  await page.locator('.play').click();
  await page.waitForTimeout(600);
  const tone = (hz) => { const n = 8000 * 3, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * hz * 2 * Math.PI / 8000) * 9000), 44 + i * 2); return b; };
  await page.locator('input[type=file]').setInputFiles([{ name: 'bass.wav', mimeType: 'audio/wav', buffer: tone(110) }, { name: 'vocals.wav', mimeType: 'audio/wav', buffer: tone(440) }]);
  await page.locator('.part').nth(1).waitFor();
  await page.waitForTimeout(500);
  step('another song starts stopped, at the beginning', (await page.locator('.play').innerText()) === 'PLAY' && (await page.locator('.clock').innerText()) === '0:00 / 0:03' && (await page.locator('.part').count()) === 2);
  // A second press while the first is still loading does nothing odd.
  await page.reload();
  await page.getByRole('button', { name: 'Try a test tune' }).dblclick();
  await page.locator('.play').waitFor({ timeout: 90000 });
  step('a double press loads one song', (await page.locator('.part').count()) === 7);
  // Keyboard only: the focused button lifts.
  await page.locator('.bar h1').click();
  await page.keyboard.press('Tab');
  await shot('7-focus');
}
if (process.argv[3] === 'files') {
  const step = (name, ok) => console.log(ok ? '  ok' : '  FAIL', name);
  const wav = (fn) => {
    const rate = 22050, n = rate * 3, buf = Buffer.alloc(44 + n * 4);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
    buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) { const v = Math.round(fn(i / rate) * 20000); buf.writeInt16LE(v, 44 + i * 4); buf.writeInt16LE(v, 46 + i * 4); }
    return buf;
  };
  const tone = (f) => wav((t) => Math.sin(2 * Math.PI * f * t));
  const names = ['vocals', 'backing_vocals', 'bass', 'kick', 'snare', 'hihat', 'toms', 'cymbals', 'lead_guitar', 'rhythm_guitar', 'piano', 'synth', 'strings', 'brass', 'sax', 'pads', 'congas', 'other'];
  const files = names.map((n, i) => ({ name: `${n}.wav`, mimeType: 'audio/wav', buffer: tone(110 + i * 40) }));
  files.push({ name: 'organ.wav', mimeType: 'audio/wav', buffer: wav(() => 0) });
  files.push({ name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not a song at all') });
  files.push({ name: 'cover.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') });
  await page.locator('input[type=file]').setInputFiles(files);
  await page.locator('.message').waitFor({ timeout: 60000 });
  await page.waitForTimeout(600);
  step(`18 parts loaded (${await page.locator('.part').count()})`, (await page.locator('.part').count()) === 18);
  const message = await page.locator('.message span').innerText();
  step(`says what was left out: ${message}`, message.includes('broken.mp3') && message.includes('organ.wav'));
  console.log('sizes', JSON.stringify(await sizeCheck()));
  await shot('8-many');
  await page.getByRole('button', { name: 'Close message' }).click();
  step('message closes', (await page.locator('.message').count()) === 0);
  await page.locator('input[type=file]').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
  step('a non-sound file is refused', (await page.locator('.message span').innerText()) === 'Those are not sound files.');
  step('and the song stays', (await page.locator('.part').count()) === 18);
  await page.locator('input[type=file]').setInputFiles([{ name: 'my song.wav', mimeType: 'audio/wav', buffer: tone(220) }]);
  await page.waitForFunction(() => document.querySelectorAll('.part').length === 1);
  await page.waitForTimeout(500);
  step(`one whole song stands ahead (${(await rows())[0]})`, /Ahead/.test((await rows())[0]));
  step('and says how to fill the room', (await page.locator('.message span').innerText()).startsWith('One file is one instrument'));
  await shot('9-one-file');
  // Dropping files on the page works too.
  await page.evaluate(async () => {
    const data = new DataTransfer();
    const make = (name) => {
      const rate = 8000, n = rate, b = new DataView(new ArrayBuffer(44 + n * 2));
      const put = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
      put(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); put(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
      b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); put(36, 'data'); b.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.sin(i / 3) * 9000, true);
      return new File([b.buffer], name, { type: 'audio/wav' });
    };
    data.items.add(make('drums.wav'));
    data.items.add(make('bass.wav'));
    for (const type of ['dragover', 'drop']) document.querySelector('.room').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.part').length === 2, null, { timeout: 30000 });
  step('dropped files load', true);
}
console.log('errors', JSON.stringify(errors.slice(0, 8)));
await browser.close();
server.close();
