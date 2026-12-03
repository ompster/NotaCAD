// Opens the built viewer from file:// in installed Chrome and Edge, offline, and loads each sample.
// Usage: node test/run.mjs [chrome|msedge] [name filter]
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { same } from './same.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const samples = join(root, 'samples');
const results = join(root, 'test', 'results');
const page_url = pathToFileURL(join(root, 'dist', 'NotaCAD.html')).href;
mkdirSync(join(samples, 'negative'), { recursive: true });
mkdirSync(results, { recursive: true });

const negative = (name, content) => { writeFileSync(join(samples, 'negative', name), content); return `negative/${name}`; };
const step = readFileSync(join(samples, 'cadprops', 'bearing-housing.step'));
const stl = Buffer.alloc(84); stl.writeUInt32LE(5000, 80);

const withRevit = readFileSync(join(root, 'dist', 'NotaCAD.html'), 'utf8').includes('id="rvt-wasm"');
const fixtures = join(root, 'vendor', 'rvt-rs', 'corpus', 'tier1');

// expect: shown (drawn), empty (opened, nothing to draw), error (clear message), any (record only)
const cases = [
  ...['block.step', 'bearing-housing.step', 'assembly.step', 'inch-block.step', 'open-surface.step', 'box.iges', 'box.stl', 'box.obj', 'box.glb', 'fixture-plate.dxf']
    .map((f) => ({ files: [`cadprops/${f}`], expect: f === 'open-surface.step' ? 'any' : 'shown' })),
  { files: ['khronos/Box-glTF-Embedded/Box.gltf'], expect: 'shown' },
  { files: ['khronos/BoxTextured-glTF/BoxTextured.gltf', 'khronos/BoxTextured-glTF/BoxTextured0.bin', 'khronos/BoxTextured-glTF/CesiumLogoFlat.png'], expect: 'shown', name: 'gltf with companions' },
  { files: ['khronos/BoxTextured-glTF/BoxTextured.gltf'], expect: 'error', name: 'gltf missing companions' },
  { files: ['khronos/Box-glTF-Draco/Box.gltf', 'khronos/Box-glTF-Draco/Box.bin'], expect: 'shown', name: 'draco gltf' },
  { files: readdirSync(join(samples, 'khronos', 'StainedGlassLamp-glTF-KTX-BasisU')).map((f) => `khronos/StainedGlassLamp-glTF-KTX-BasisU/${f}`).sort((a) => (a.endsWith('.gltf') ? -1 : 1)), expect: 'shown', name: 'ktx2 gltf' },
  { files: ['../visualization_-_conference_room.dwg'], expect: 'shown' },
  ...readdirSync(join(samples, 'libredwg')).map((f) => ({ files: [`libredwg/${f}`], expect: 'any' })),
  { files: [negative('garbage.dwg', 'AC1024 this is not really a drawing')], expect: 'error' },
  { files: [negative('truncated.dwg', readFileSync(join(root, 'visualization_-_conference_room.dwg')).subarray(0, 20000))], expect: 'error' },
  { files: [negative('not-a-step.step', 'hello, this is a text file\n')], expect: 'error' },
  { files: [negative('truncated.step', step.subarray(0, step.length / 2))], expect: 'any' },
  { files: [negative('truncated.stl', stl)], expect: 'error' },
  { files: [negative('garbage.glb', 'not a glb')], expect: 'error' },
  { files: [negative('garbage.dxf', 'not a dxf')], expect: 'error' },
  { files: [negative('garbage.iges', 'not an iges')], expect: 'error' },
  { files: [negative('garbage.obj', 'not an obj')], expect: 'error' },
  { files: [negative('garbage.rvt', 'not a revit file')], expect: 'error' },
  { files: [negative('model.ifc', 'ISO-10303-21;')], expect: 'error' },
  ...['revit-ref/RE1-Architecture.ifc', 'ifc/IfcOpenHouse_IFC4.ifc', 'ifc/AC20-FZK-Haus.ifc', 'ifc/KIT-Simple-Road-Test-Web-IFC4x3_RC2.ifc', 'ifc/duplex.ifc'].map((f) => ({ files: [f], expect: 'shown' })),
  { files: [negative('empty.stl', '')], expect: 'error' },
  ...(withRevit ? [
    ...['revit/Revit_IFC5_Einhoven.rvt', 'revit/2024_Core_Interior.rvt', 'revit/RE1-Architecture.rvt', 'revit/RE1-Mechanical.rvt'].map((f) => ({ files: [f], expect: 'shown' })),
    ...['revit/Column_Square_Tollerance.rfa', 'revit/familyDocumentTests.rfa'].map((f) => ({ files: [f], expect: 'any' })),
    ...(existsSync(fixtures) ? readdirSync(fixtures, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({ files: [`../vendor/rvt-rs/corpus/tier1/${d.name}/${d.name}.rvt`], expect: 'any' })) : []),
  ] : []),
];

const [only, filter] = process.argv.slice(2);
const report = [];
let failures = 0;
for (const channel of only ? [only] : ['chrome', 'msedge']) {
  const browser = await chromium.launch({ channel, args: ['--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 } });
  await context.setOffline(true);
  await context.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  console.log(`\n== ${channel} ${browser.version()} (offline)`);
  for (const test of cases) {
    const name = test.name ?? test.files[0].split('/').pop();
    if (filter && !name.includes(filter)) continue;
    const page = await context.newPage();
    const requests = [];
    const errors = [];
    page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()); });
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(page_url);
    const started = Date.now();
    await page.setInputFiles('#file', test.files.map((f) => join(samples, f)));
    let state = 'timeout';
    try {
      await page.waitForFunction(() => ['shown', 'empty', 'error'].includes(document.body.dataset.state), null, { timeout: 600000 });
      state = await page.evaluate(() => document.body.dataset.state);
    } catch (err) { errors.push(err.message.split('\n')[0]); }
    const seconds = (Date.now() - started) / 1000;
    const detail = await page.evaluate(() => {
      const pairs = (id) => [...document.querySelectorAll(`#${id} dt`)].map((dt) => `${dt.textContent}: ${dt.nextElementSibling.textContent}`);
      const t = (id) => (document.getElementById(id).hidden ? '' : document.getElementById(id).textContent.trim());
      return { info: pairs('info'), dims: pairs('dims'), revit: pairs('revit-info'), revitLists: [...document.querySelectorAll('#revit-lists h3')].map((h) => `${h.textContent}: ${[...h.nextElementSibling.children].map((li) => li.textContent.slice(0, 200)).join(' | ')}`), issues: [...document.querySelectorAll('#issues li')].map((li) => li.textContent), error: t('error-text') && !document.getElementById('error').hidden ? t('error-text') : '', banner: t('banner'), violations: window.__violations };
    }).catch((err) => ({ evaluateFailed: err.message }));
    const shot = join(results, `${channel}-${name.replace(/[^\w.-]+/g, '_')}.png`);
    await page.screenshot({ path: shot }).catch(() => {});
    const ok = (test.expect === 'any' ? state !== 'timeout' : state === test.expect) && !requests.length && !detail.violations?.length && !errors.some((e) => e.startsWith('pageerror'));
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} -> ${state} in ${seconds.toFixed(1)}s`);
    console.log(`     ${JSON.stringify({ ...detail, requests, errors: errors.slice(0, 5) })}`);
    report.push({ channel, name, expect: test.expect, state, ok, seconds, ...detail, requests, errors });
    await page.close();
  }

  if (!filter) {
    // Interaction: drag and drop, orbit, pan, zoom, fit, views, and proof that the CSP blocks requests.
    const page = await context.newPage();
    await page.goto(page_url);
    const bytes = readFileSync(join(samples, 'cadprops', 'bearing-housing.step')).toString('base64');
    const handle = await page.evaluateHandle((b64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'dropped.step'));
      return transfer;
    }, bytes);
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#viewport', type, { dataTransfer: handle });
    await page.waitForFunction(() => document.body.dataset.state === 'shown', null, { timeout: 60000 });
    const canvas = page.locator('#viewport canvas');
    const grab = () => canvas.screenshot({ mask: ['header', '#tools', '#help', '#scale'].map((s) => page.locator(s)), maskColor: '#000000' });
    const box = await canvas.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const checks = { dragAndDrop: true };
    const gesture = async (button) => { await page.mouse.move(x, y); await page.mouse.down({ button }); await page.mouse.move(x + 120, y + 60, { steps: 8 }); await page.mouse.up({ button }); await page.waitForTimeout(150); };
    let before = await grab();
    for (const [label, act] of [['orbit', () => gesture('left')], ['pan', () => gesture('right')], ['zoom', async () => { await page.mouse.move(x, y); await page.mouse.wheel(0, -600); await page.waitForTimeout(200); }], ['fit', () => page.click('#fit')], ['topView', () => page.click('[data-view=top]')]]) {
      await act();
      await page.waitForTimeout(150);
      const after = await grab();
      checks[label] = !(await same(page, after, before));
      before = after;
    }
    // Online this time, so a block can only come from the Content Security Policy.
    await context.setOffline(false);
    checks.cspBlocks = await page.evaluate(async () => {
      const seen = [];
      document.addEventListener('securitypolicyviolation', (e) => seen.push(e.violatedDirective));
      await fetch('https://example.invalid/x').catch(() => {});
      try { new WebSocket('wss://example.invalid/x'); } catch {}
      new Image().src = 'https://example.invalid/i.png';
      const s = document.createElement('script'); s.src = 'https://example.invalid/s.js'; document.head.append(s);
      navigator.sendBeacon?.('https://example.invalid/b');
      await new Promise((r) => setTimeout(r, 500));
      return seen.sort().join(', ');
    });
    // The decoders run in a blob worker, which must inherit the same policy.
    checks.workerCspBlocks = await page.evaluate(() => new Promise((resolve) => {
      const source = `const seen = []; self.addEventListener('securitypolicyviolation', (e) => seen.push(e.violatedDirective));
        fetch('https://example.invalid/w').then(() => 'allowed', () => 'rejected').then((r) => setTimeout(() => postMessage(r + ' ' + seen.join(',')), 500));`;
      const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      worker.onmessage = (e) => { worker.terminate(); resolve(e.data); };
    }));
    await context.setOffline(true);
    await page.click('#about');
    checks.licencesShown = (await page.textContent('#about-text')).length;
    const ok = Object.values(checks).every(Boolean) && /connect-src/.test(checks.cspBlocks) && /^rejected connect-src/.test(checks.workerCspBlocks);
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'} interaction ${JSON.stringify(checks)}`);
    report.push({ channel, name: 'interaction', ok, checks });
    await page.close();
  }
  await browser.close();
}
writeFileSync(join(results, 'report.json'), JSON.stringify(report, null, 2));
console.log(`\n${failures ? `${failures} FAILED` : 'All checks passed'}${withRevit ? '' : ' (Revit NOT tested: build has no Revit support)'}`);
process.exitCode = failures ? 1 : 0;
