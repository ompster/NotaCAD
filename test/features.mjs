// Measure, section, object list and family previews, offline in installed Chrome and Edge.
// Usage: node test/features.mjs [chrome|msedge]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { same } from './same.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const results = join(root, 'test', 'results');
const url = pathToFileURL(join(root, 'dist', 'NotaCAD.html')).href;
mkdirSync(results, { recursive: true });
let failures = 0;
const check = (name, ok, detail) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail ?? ''}`); };

for (const channel of process.argv[2] ? [process.argv[2]] : ['chrome', 'msedge']) {
  const browser = await chromium.launch({ channel, args: ['--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 } });
  await context.setOffline(true);
  await context.addInitScript(() => {
    window.__violations = [];
    // Each page starts in the default theme.
    localStorage.clear();
    document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  console.log(`\n== ${channel} (offline)`);

  const run = async (file, body) => {
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text().slice(0, 200)); });
    page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) problems.push(r.url()); });
    try {
      await page.goto(url);
      await page.setInputFiles('#file', join(root, file));
      await page.waitForFunction(() => ['shown', 'empty', 'error'].includes(document.body.dataset.state), null, { timeout: 600000 });
      await page.waitForTimeout(300);
      const canvas = page.locator('#viewport canvas');
      const grab = async () => { await page.waitForTimeout(200); return canvas.screenshot({ mask: ['header', '#tools', '#help', '#scale'].map((s) => page.locator(s)), maskColor: '#000000' }); };
      await body(page, grab, await canvas.boundingBox(), (suffix) => page.screenshot({ path: join(results, `${channel}-feature-${suffix}.png`) }));
      problems.push(...await page.evaluate(() => window.__violations));
    } catch (error) { problems.push(error.message.split('\n')[0]); }
    check(`${file.split('/').pop()} no errors, requests or CSP violations`, !problems.length, problems.slice(0, 4).join(' | '));
    await page.close();
  };

  // Screen pixels of the canvas whose colour passes the test, as extreme points.
  const extremes = (page, png, kind, region) => page.evaluate(async ([data, kind, region]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const c = document.createElement('canvas');
    c.width = image.width; c.height = image.height;
    const g = c.getContext('2d');
    g.drawImage(image, 0, 0);
    const p = g.getImageData(0, 0, c.width, c.height).data;
    const on = [];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if (region && (x < region[0] || x > region[1] || y < region[2] || y > region[3])) continue;
      const [r, gr, b] = p.subarray((y * c.width + x) * 4, (y * c.width + x) * 4 + 3);
      if (kind === 'red' ? r > 90 && r > 2 * gr && r > 2 * b : r + gr + b > 330) on.push([x, y]);
    }
    const xs = on.map((q) => q[0]);
    const ys = on.map((q) => q[1]);
    const left = xs.reduce((a, b) => Math.min(a, b), 1e9);
    const right = xs.reduce((a, b) => Math.max(a, b), -1);
    const bottom = ys.reduce((a, b) => Math.max(a, b), -1);
    const at = (x) => on.filter((q) => q[0] === x).reduce((a, b) => (b[1] > a[1] ? b : a));
    return { left, right, bottom, leftPoint: at(left), rightPoint: at(right) };
  }, [png.toString('base64'), kind, region ?? null]);

  await run('samples/khronos/Box-glTF-Embedded/Box.gltf', async (page, grab, box, shot) => {
    await page.click('#grid');
    await page.click('[data-view=front]');
    const e = await extremes(page, await grab(), 'red');
    await page.click('#measure-toggle');
    // Click a few pixels inside two corners; snapping has to find the corners themselves.
    for (const x of [e.left + 4, e.right - 4]) await page.mouse.click(box.x + x, box.y + e.bottom - 4);
    const list = await page.$$eval('#measure-list li', (l) => l.map((i) => i.textContent));
    check('measure snaps to a cube edge', /^1 m \(ΔX 1, ΔY 0, ΔZ 0\)/.test(list[0] ?? ''), JSON.stringify(list));
    await shot('measure-box');
    const before = await grab();
    await page.mouse.move(box.x + 300, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 420, box.y + 340, { steps: 6 }); await page.mouse.up();
    check('dragging still orbits while measuring, without adding points', !(await same(page, await grab(), before)) && (await page.$$('#measure-list li')).length === 1);
    await page.click('#measure-clear');
    check('measurements clear', (await page.$$('#measure-list li')).length === 0);
    await page.keyboard.press('Escape');
    check('Escape leaves measuring', (await page.getAttribute('#measure-toggle', 'aria-pressed')) === 'false');
  });

  await run('samples/cadprops/fixture-plate.dxf', async (page, grab, box, shot) => {
    // White linework on blue is what this pixel search expects.
    await page.click('#theme');
    await page.click('#grid');
    await page.click('[data-view=top]');
    await grab();
    // The themes lay the view out differently.
    box = await page.locator('#viewport canvas').boundingBox();
    // The lower section view of the plate, which is 100 mm wide; the region leaves out the title block.
    // Offsets from the middle of the view, which scale with its height.
    const scale = box.height / 752;
    const near = (x, y) => [box.width / 2 + x * scale, box.height / 2 + y * scale];
    const [[x0, y0], [x1, y1]] = [near(-260, 109), near(19, 224)];
    const e = await extremes(page, await grab(), 'bright', [x0, x1, y0, y1]);
    await page.click('#measure-toggle');
    for (const [x, y] of [e.leftPoint, e.rightPoint]) await page.mouse.click(box.x + x, box.y + y);
    const list = await page.$$eval('#measure-list li', (l) => l.map((i) => i.textContent));
    check('measure picks lines in a flat drawing', /ΔX 100(\.0\d*)?,/.test(list[0] ?? ''), JSON.stringify(list));
    await shot('measure-dxf');
    await page.click('#measure-toggle');
    const rows = await page.$$eval('#objects-list > li > details > summary .name, #objects-list > li > .row .name', (l) => l.map((i) => i.textContent));
    check('DXF lists layers', rows.length > 0 && rows.every((r) => r.startsWith('Layer ')), JSON.stringify(rows));
    const before = await grab();
    await page.locator('#objects-list input[type=checkbox]').first().click();
    check('unticking a layer changes the view', !(await same(page, await grab(), before)));
    await page.click('#objects-all');
    check('Show all restores it', await same(page, await grab(), before));
  });

  await run('visualization_-_conference_room.dwg', async (page, grab, box, shot) => {
    const names = await page.$$eval('#objects-list > li > details > summary .name', (l) => l.map((i) => i.textContent));
    const parts = await page.$$eval('#objects-list ul .name', (l) => l.map((i) => `${i.textContent} ${i.parentElement.querySelector('.muted')?.textContent ?? ''}`));
    check('DWG lists layers and the solids in them', names.length >= 1 && parts.length > 10, `${names.join('; ')}: ${parts.length} entries, e.g. ${parts.slice(0, 6).join('; ')}`);
    const whole = await grab();
    await page.click('#section-toggle');
    const cut = await grab();
    check('section changes the view', !(await same(page, cut, whole)), await page.textContent('#section-value'));
    await shot('section-dwg');
    await page.fill('#section-position', '400');
    check('section slider moves the cut', !(await same(page, await grab(), cut)));
    await page.check('#section-flip');
    await page.selectOption('#section-axis', '0');
    await grab();
    await page.click('#section-toggle');
    check('turning the section off restores the model', await same(page, await grab(), whole));
    // Click the model to select it, hide it, and bring it back.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const chosen = await page.$$eval('#objects-list .row.selected .name', (l) => l.map((i) => i.textContent));
    check('clicking the view selects an object', chosen.length === 1, JSON.stringify(chosen));
    await shot('select-dwg');
    await page.keyboard.press('h');
    const hidden = await grab();
    check('H hides the selection', !(await same(page, hidden, whole)));
    await page.click('#objects-all');
    check('Show all brings it back', await same(page, await grab(), whole));
  });

  await run('samples/libredwg/example_2018.dwg', async (page, grab) => {
    const names = await page.$$eval('#objects-list > li > details > summary .name, #objects-list > li > .row .name', (l) => l.map((i) => i.textContent));
    check('a layered DWG lists each layer', names.includes('Layer Tavolo 2') && names.includes('Layer Tavolo 3'), names.join('; '));
    const before = await grab();
    await page.locator('#objects-list > li', { hasText: 'Layer Tavolo 3' }).locator('input[type=checkbox]').first().click();
    check('unticking a DWG layer changes the view', !(await same(page, await grab(), before)));
    // Measuring must not stay on when the next file cannot be opened.
    await page.click('#measure-toggle');
    await page.setInputFiles('#file', { name: 'bad.stl', mimeType: 'model/stl', buffer: Buffer.alloc(0) });
    await page.waitForFunction(() => document.body.dataset.state === 'error');
    const left = await page.evaluate(() => [document.getElementById('measure-toggle').getAttribute('aria-pressed'), document.querySelector('#viewport canvas').style.cursor, document.getElementById('measure').hidden]);
    check('a failed load turns measuring off', left[0] === 'false' && left[1] === '' && left[2] === true, JSON.stringify(left));
  });

  await run('samples/cadprops/assembly.step', async (page, grab, box, shot) => {
    const names = await page.$$eval('#objects-list .name', (l) => l.map((i) => i.textContent));
    check('STEP assembly lists its parts', names.length > 1, names.slice(0, 10).join('; '));
    const before = await grab();
    await page.locator('#objects-list .name').first().click();
    await page.click('#objects-only');
    await grab();
    await page.click('#objects-all');
    await page.locator('#objects-list .name').first().click();
    await page.locator('#objects-list input[type=checkbox]').first().click();
    check('hiding a part changes the view', !(await same(page, await grab(), before)));
    await shot('tree-step');
  });

  await run('samples/revit/RE1-Architecture.rvt', async (page, grab, box, shot) => {
    const names = await page.$$eval('#objects-list > li > details > summary .name', (l) => l.map((i) => i.textContent));
    check('Revit lists element types', names.length > 1, names.join('; '));
    const before = await grab();
    await page.locator('#objects-list input[type=checkbox]').first().click();
    check('hiding a Revit type changes the view', !(await same(page, await grab(), before)));
    await page.click('#section-toggle');
    await grab();
    await shot('section-rvt');
  });

  for (const file of ['samples/revit/Column_Square_Tollerance.rfa', 'samples/revit/familyDocumentTests.rfa']) {
    await run(file, async (page, grab, box, shot) => {
      const picture = await page.evaluate(async () => {
        const img = document.getElementById('preview-image');
        if (document.getElementById('preview').hidden) return null;
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      });
      check('family shows its stored picture', picture?.[0] > 0, JSON.stringify(picture));
      await shot(file.split('/').pop());
    });
  }
  await run('samples/cadprops/block.step', async (page, grab) => {
    const studio = await grab();
    await page.click('#theme');
    check('the theme switches', (await page.getAttribute('html', 'data-theme')) === 'blueprint' && !(await same(page, await grab(), studio)));
    await page.keyboard.press('t');
    check('T switches back to the same picture', await same(page, await grab(), studio));
    await page.click('#about');
    const about = await page.textContent('#about-text');
    check('About states the licence and where the source is', /GNU General Public License, version 3/.test(about.slice(0, 600)) && about.slice(0, 600).includes('NotaCAD-source.zip'));
  });
  await browser.close();
}
console.log(failures ? `\n${failures} FAILED` : '\nAll feature checks passed');
process.exitCode = failures ? 1 : 0;
