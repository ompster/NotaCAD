// Films the website's clips and takes its pictures from the built viewer, frame by frame so they are smooth whatever
// the machine's speed. Run after npm run build. Needs Chrome, ffmpeg on PATH and samples/cadprops/fixture-plate.dxf.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(root, 'package.json'))('playwright-core');
const media = join(root, 'docs', 'media');
const tmp = mkdtempSync(join(tmpdir(), 'notacad-site-'));
mkdirSync(media, { recursive: true });
mkdirSync(join(root, 'docs', 'img'), { recursive: true });
for (const name of ['logo.png', 'favicon.png']) copyFileSync(join(root, 'assets', name), join(root, 'docs', 'img', name));
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const bare = async (page) => { await page.click('#panel-hide'); await page.evaluate(() => { for (const s of ['header', '#tools', '#help', '#scale', '#panel-show']) { const e = document.querySelector(s); if (e) e.style.visibility = 'hidden'; } }); };
const zoom = async (page, steps = 5) => { await page.mouse.move(640, 400); for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, -150); await page.waitForTimeout(250); } await page.waitForTimeout(600); };
async function start(sample, { theme = 'studio', chrome = false, steps = 5 } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
  await page.addInitScript((t) => { localStorage.clear(); localStorage.setItem('notacad-theme', t); }, theme);
  await page.goto(pathToFileURL(join(root, 'dist', 'NotaCAD.html')).href);
  await page.click('#empty-samples');
  await page.locator('#samples-list button', { hasText: sample }).first().click();
  await page.waitForFunction(() => document.body.dataset.state === 'shown', null, { timeout: 200000 });
  if (await page.isVisible('#banner')) await page.click('#banner-close');
  if (!chrome) { await bare(page); await zoom(page, steps); }
  await page.waitForTimeout(900);
  return page;
}
let clipName = '';
let n = 0;
const begin = (name) => { clipName = name; n = 0; rmSync(join(tmp, name), { recursive: true, force: true }); mkdirSync(join(tmp, name), { recursive: true }); };
const frame = async (page, times = 1) => { for (let i = 0; i < times; i++) { await page.screenshot({ path: join(tmp, clipName, `${String(n++).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 92 }); } };
function encode(name, { fps = 30, gop = 30 } = {}) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(tmp, name, '%04d.jpg'), '-vf', 'scale=1280:800:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-g', String(gop), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', join(media, `${name}.mp4`)]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(tmp, name, '0000.jpg'), '-vf', 'scale=1280:800:flags=lanczos', '-quality', '86', join(media, `${name}.webp`)]);
  console.log(name, n, 'frames');
}
async function drag(page, dx, dy, steps, from = [640, 430]) {
  await page.mouse.move(...from); await page.mouse.down();
  for (let i = 1; i <= steps; i++) { const t = i / steps; const e = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; await page.mouse.move(from[0] + dx * e, from[1] + dy * e); await frame(page); }
  await page.mouse.up();
}
const slide = (page, v) => page.$eval('#section-position', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);

let page = await start('Apartment, as IFC');
begin('orbit'); await drag(page, 330, 0, 75, [450, 430]); await drag(page, -330, 0, 75, [780, 430]); encode('orbit');
await page.close();

page = await start('Apartment, as IFC', { chrome: true });
await page.click('#section-toggle'); await bare(page); await zoom(page);
begin('section');
for (let i = 0; i <= 90; i++) { await slide(page, Math.round(1000 - (i / 90) * 800)); await frame(page); }
encode('section', { gop: 1 });
await page.close();

page = await start('Apartment, as IFC', { chrome: true });
const walls = page.locator('#objects-list > li', { hasText: /^Wall/ }).locator('input[type=checkbox]').first();
const slab = page.locator('#objects-list > li', { hasText: /^Slab/ }).locator('input[type=checkbox]').first();
await walls.scrollIntoViewIfNeeded();
begin('parts'); await frame(page, 20); await slab.click(); await frame(page, 25); await walls.click(); await frame(page, 45); await walls.click(); await frame(page, 12); await slab.click(); await frame(page, 15); encode('parts', { gop: 4 });
await page.close();

page = await start('Bearing housing', { chrome: true });
await page.click('#measure-toggle'); await page.waitForTimeout(300);
begin('measure'); await frame(page, 15);
for (const [x, y] of [[525, 655], [694, 532]]) { await page.mouse.move(x - 60, y + 40); for (let i = 1; i <= 12; i++) { await page.mouse.move(x - 60 + 5 * i, y + 40 - (40 / 12) * i); await frame(page); } await page.mouse.click(x, y); await page.waitForTimeout(150); await frame(page, 18); }
await frame(page, 30); encode('measure', { gop: 4 });
await page.close();

page = await start('Stained glass lamp', { steps: 3 });
begin('lamp'); await drag(page, 420, 0, 90, [420, 430]); await drag(page, -420, 0, 90, [840, 430]); encode('lamp');
await page.close();

page = await start('Apartment, as IFC', { theme: 'blueprint' });
begin('blueprint'); await drag(page, 260, -40, 70, [500, 440]); await drag(page, -260, 40, 70, [760, 400]); encode('blueprint');
await page.close();

page = await start('Hatch patterns', { chrome: true });
await page.locator('input[type=file]').first().setInputFiles(join(root, 'samples', 'cadprops', 'fixture-plate.dxf'));
await page.waitForFunction(() => document.body.textContent.includes('Showing fixture-plate.dxf') && document.body.dataset.state === 'shown', null, { timeout: 200000 });
await page.waitForTimeout(1200);
const still = join(tmp, 'drawing.png');
await page.screenshot({ path: still });
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', still, '-vf', 'scale=1600:-1', '-quality', '84', join(media, 'drawing.webp')]);
await page.close();
await browser.close();
rmSync(tmp, { recursive: true, force: true });
