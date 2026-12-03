// Takes the website's pictures from the built viewer, using its own samples. Run after npm run build.
import { chromium } from 'playwright-core';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs', 'img');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const encoder = await browser.newPage();
const webp = async (png, name, width) => {
  const data = await encoder.evaluate(async ([png, width]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const c = Object.assign(document.createElement('canvas'), { width, height: Math.round((image.height * width) / image.width) });
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.86).split(',')[1];
  }, [png.toString('base64'), width]);
  writeFileSync(join(out, name), Buffer.from(data, 'base64'));
  console.log(`${name} ${Math.round((data.length * 0.75) / 1024)} KB`);
};

async function shot(sample, name, width, { clip, view, bare } = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 2 });
  await page.addInitScript(() => localStorage.clear());
  await page.goto(pathToFileURL(join(root, 'dist', 'NotaCAD.html')).href);
  await page.click('#empty-samples');
  await page.locator('#samples-list button', { hasText: sample }).first().click();
  await page.waitForFunction(() => document.body.dataset.state === 'shown', null, { timeout: 200000 });
  if (await page.isVisible('#banner')) await page.click('#banner-close');
  if (view) await page.click(`[data-view=${view}]`);
  await page.click('#panel-hide');
  // The card pictures show the model alone.
  if (bare) await page.evaluate(() => { for (const s of ['header', '#tools', '#help', '#scale', '#panel-show']) document.querySelector(s).style.visibility = 'hidden'; });
  await page.waitForTimeout(900);
  await webp(await page.screenshot({ clip }), name, width);
  await page.close();
}

await shot('Apartment, architecture', 'hero.webp', 1800);
await shot('Bearing housing', 'sizes.webp', 720, { bare: true, clip: { x: 200, y: 110, width: 800, height: 520 } });
await shot('Hatch patterns', 'drawings.webp', 720, { bare: true, clip: { x: 250, y: 190, width: 700, height: 455 } });
await shot('Stained glass lamp', 'lamp.webp', 720, { bare: true, clip: { x: 250, y: 110, width: 700, height: 455 } });
for (const name of ['logo.png', 'favicon.png']) copyFileSync(join(root, 'assets', name), join(out, name));
await browser.close();
