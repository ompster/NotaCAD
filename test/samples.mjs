// Opens every built-in sample, offline, and checks the warning, panel and theme controls.
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = join(root, 'test', 'results');
mkdirSync(results, { recursive: true });
const index = JSON.parse(readFileSync(join(root, 'examples', 'index.json'), 'utf8'));
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); if (!ok) failures++; };

const browser = await chromium.launch({ channel: process.argv[2] ?? 'chrome', args: ['--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 1300, height: 800 } });
await context.setOffline(true);
await context.addInitScript(() => { window.__v = []; document.addEventListener('securitypolicyviolation', (e) => window.__v.push(e.violatedDirective)); });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(pathToFileURL(join(root, 'dist', 'NotaCAD.html')).href);
await page.screenshot({ path: join(results, 'samples-start.png') });

for (const [n, sample] of index.entries()) {
  await page.click((await page.isVisible('#empty-samples')) ? '#empty-samples' : '#samples');
  if (!n) await page.screenshot({ path: join(results, 'samples-list.png') });
  await page.evaluate(() => { delete document.body.dataset.state; });
  await page.locator('#samples-list button').nth(n).click();
  await page.waitForFunction(() => ['shown', 'empty', 'error'].includes(document.body.dataset.state), null, { timeout: 600000 });
  await page.waitForTimeout(500);
  const [state, status, error] = await page.evaluate(() => [document.body.dataset.state, document.querySelector('#status').textContent, document.querySelector('#error-text').textContent]);
  // The family file holds no 3D geometry, only the picture Revit saved.
  check(`${sample.format} ${sample.title}`, state === (sample.format === 'RFA' ? 'empty' : 'shown'), `${state} | ${status} | ${error}`);
  await page.screenshot({ path: join(results, `sample-${n}.png`) });
  if (sample.format === 'RVT' && sample.title.includes('architecture')) {
    const warning = await page.textContent('#banner-text');
    await page.click('#banner-close');
    check('the warning can be dismissed', !(await page.isVisible('#banner')));
    check('a dismissed warning stays in the panel', (await page.textContent('#issues')).includes(warning));
    await page.click('#panel-hide');
    await page.waitForTimeout(300);
    check('the info panel folds away', !(await page.isVisible('#panel')) && (await page.isVisible('#panel-show')));
    await page.screenshot({ path: join(results, 'panel-closed-studio.png') });
    await page.click('#theme');
    await page.waitForTimeout(300);
    check('the button just says Theme and switches', (await page.textContent('#theme')).trim() === 'Theme' && (await page.getAttribute('html', 'data-theme')) === 'blueprint');
    await page.screenshot({ path: join(results, 'panel-closed-blueprint.png') });
    await page.click('#panel-show');
    check('the info panel comes back', await page.isVisible('#panel'));
    await page.screenshot({ path: join(results, 'panel-open-blueprint.png') });
    await page.click('#theme');
    await page.keyboard.press('i');
    check('I folds the panel', !(await page.isVisible('#panel')));
    const label = await page.textContent('#panel-show');
    check('a folded panel says it holds notes', label.startsWith('Show info (') && label.includes('note'), label);
    await page.screenshot({ path: join(results, 'panel-notes.png') });
    await page.click('#section-toggle');
    check('opening Section brings the panel back', await page.isVisible('#section'));
    await page.click('#section-toggle');
  }
}
check('no errors or policy violations', !errors.length && !(await page.evaluate(() => window.__v.length)), errors.join(' | '));
await browser.close();
console.log(failures ? `${failures} FAILED` : 'All sample checks passed');
process.exit(failures ? 1 : 0);
