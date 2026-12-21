// A finger on a phone-sized screen: dragging a name moves the part, swiping the floor scrolls the page.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
await page.goto(`file://${process.cwd()}/dist/room.html`);
await page.getByRole('button', { name: 'Try a test tune' }).tap();
await page.locator('.play').waitFor({ timeout: 90000 });
await page.waitForTimeout(800);
const cdp = await page.context().newCDPSession(page);
const swipe = async (x, y, dx, dy) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 12, y: y + (dy * i) / 12 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(500);
};
const bass = () => page.locator('.part', { hasText: 'BASS' }).innerText();
let failed = 0;
const step = (name, ok) => { console.log(`  ${ok ? 'ok' : 'FAIL'} ${name}`); if (!ok) failed++; };
const tag = await page.locator('.tag', { hasText: 'Bass' }).boundingBox();
const before = await bass();
await swipe(tag.x + tag.width / 2, tag.y + tag.height / 2, -90, 70);
const after = await bass();
step(`a finger moves a part (${before.replace('\n', ': ')} -> ${after.replace('\n', ': ')})`, before !== after);
step('and the page does not move under it', (await page.evaluate(() => scrollY)) === 0);
const view = await page.locator('.view').boundingBox();
await swipe(view.x + 40, view.y + view.height - 30, 0, -220);
step(`swiping the empty floor scrolls the page (${await page.evaluate(() => scrollY)} px)`, (await page.evaluate(() => scrollY)) > 80);
await browser.close();
process.exit(failed ? 1 : 0);
