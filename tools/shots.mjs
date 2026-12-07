// Screenshots + demo video for Solana Radar Trader.
// Serves out/dashboard/ locally, drives it in Playwright Chromium (headless
// shell), takes 4 JPEG screenshots and records a ~75 s tour video.
// Usage: node tools/shots.mjs
// Output: screenshots/1-screener.jpg … 4-method.jpg, demo/demo-raw.webm
// (convert to mp4 with: ffmpeg -i demo/demo-raw.webm -c:v libx264 -pix_fmt yuv420p -crf 23 demo/demo.mp4)

import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dashDir = join(root, 'out', 'dashboard');
const shotsDir = join(root, 'screenshots');
const demoDir = join(root, 'demo');
mkdirSync(shotsDir, { recursive: true });
mkdirSync(demoDir, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

const server = createServer((req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const file = join(dashDir, path);
  if (!existsSync(file) || !file.startsWith(dashDir)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/`;

const exe = '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell';
const browser = await chromium.launch({ executablePath: exe });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: demoDir, size: { width: 1280, height: 720 } },
});
const page = await context.newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(url, { waitUntil: 'networkidle' });
await sleep(1500);

// 1. Screener (top of page).
await page.screenshot({ path: join(shotsDir, '1-screener.jpg'), type: 'jpeg', quality: 82 });
console.log('shot 1-screener.jpg');
// 2. Backtest section.
await page.locator('#backtest').scrollIntoViewIfNeeded();
await sleep(1200);
await page.screenshot({ path: join(shotsDir, '2-backtest.jpg'), type: 'jpeg', quality: 82 });
console.log('shot 2-backtest.jpg');
// 3. Sizer section.
await page.locator('#sizer').scrollIntoViewIfNeeded();
await sleep(1200);
await page.screenshot({ path: join(shotsDir, '3-sizer.jpg'), type: 'jpeg', quality: 82 });
console.log('shot 3-sizer.jpg');
// 4. Method section.
await page.locator('#method').scrollIntoViewIfNeeded();
await sleep(1200);
await page.screenshot({ path: join(shotsDir, '4-method.jpg'), type: 'jpeg', quality: 82 });
console.log('shot 4-method.jpg');

// Slow tour for the video: back to top, then linger on each section.
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
await sleep(4000);
for (const sel of ['#screen', '#backtest', '#sizer', '#method']) {
  await page.locator(sel).scrollIntoViewIfNeeded();
  await sleep(9000);
  await page.mouse.wheel(0, 300);
  await sleep(6000);
}
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
await sleep(3000);

await context.close();
await browser.close();
server.close();
console.log('video saved to demo/ (webm); convert with ffmpeg to demo.mp4');
